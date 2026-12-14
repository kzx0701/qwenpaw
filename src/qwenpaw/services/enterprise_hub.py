# -*- coding: utf-8 -*-
"""Newdee Enterprise Hub client, encrypted connection state, and turn hooks.

This module keeps the user's password out of persistent state. The model
credential is persisted by QwenPaw's provider manager; only the control-plane
session used for credit queries lives in ``connection.json``, encrypted with
the host's secret store.
"""

from __future__ import annotations

import asyncio
from contextvars import ContextVar
from dataclasses import dataclass
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import tempfile
from typing import Any
from urllib.parse import urljoin
from urllib.parse import urlsplit, urlunsplit

import httpx

from ..constant import WORKING_DIR
from ..hooks.base import LifecycleHook
from ..providers.provider_manager import ProviderManager
from ..runtime.hooks import HookContext, HookResult
from ..runtime.phases import Phase
from ..security.secret_store import decrypt, encrypt

PLUGIN_ID = "newdee-enterprise-hub"
PROVIDER_ID = "newdee-enterprise-hub"
_ENTERPRISE_MCP_PATH = "/api/hub/my/enterprise-mcp"
_ENTERPRISE_MCP_KEY_PREFIX = "enterprise-hub-"
_ENTERPRISE_MCP_MANAGED_BY = "newdee-enterprise-hub"
STATE_PATH = WORKING_DIR / "plugin-data" / PLUGIN_ID / "connection.json"
LAST_ACCOUNT_PATH = STATE_PATH.with_name("last_account.json")
SAVED_PROFILES_PATH = STATE_PATH.with_name("saved_profiles.json")

_MAX_SAVED_PROFILES = 20

_SUBMISSION_RE = re.compile(r"[a-f0-9]{32}")
_REF_RE = re.compile(r"[A-Za-z0-9_-]{1,128}")
_RUNTIME_SUFFIX = "/api/hub/model-runtime/v1"

logger = logging.getLogger("qwenpaw.services.enterprise_hub")


class HubError(RuntimeError):
    """A stable error code safe to return to the frontend."""


@dataclass(frozen=True)
class HubConnection:
    base_url: str
    username: str
    session_token: str


@dataclass(frozen=True)
class LastAccount:
    base_url: str
    username: str


@dataclass(frozen=True)
class SavedHubProfile:
    base_url: str
    username: str
    password: str = ""


@dataclass(frozen=True)
class SavedHubPreferences:
    remember_account: bool
    remember_password: bool
    last_base_url: str | None
    profiles: tuple[SavedHubProfile, ...]


@dataclass(frozen=True)
class HubConnectResult:
    connection: HubConnection
    model_url: str
    model_token: str
    catalog: dict[str, Any]
    usage: dict[str, Any] | None


def normalize_base_url(raw: str) -> str:
    """Normalize an HTTP(S) Hub URL while preserving an optional base path."""
    candidate = str(raw or "").strip().rstrip("/")
    if "://" not in candidate:
        candidate = f"https://{candidate}"
    try:
        parsed = urlsplit(candidate)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.hostname
            or any(character.isspace() for character in parsed.netloc)
            or parsed.username is not None
            or parsed.password is not None
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError
        _ = parsed.port
    except (TypeError, ValueError) as exc:
        raise HubError("invalid_url") from exc
    return urlunsplit(
        (parsed.scheme, parsed.netloc, parsed.path.rstrip("/"), "", ""),
    )


def _require_string(payload: Any, field: str) -> str:
    if not isinstance(payload, dict):
        raise HubError("server_error_invalid_response")
    value = payload.get(field)
    if not isinstance(value, str) or not value.strip():
        raise HubError("server_error_invalid_response")
    return value.strip()


def models_from_catalog(catalog: Any) -> list[dict[str, Any]]:
    """Map the Hub directory payload to fields understood by ProviderManager."""
    if not isinstance(catalog, dict) or not isinstance(catalog.get("models"), list):
        raise HubError("server_error_invalid_catalog")
    result: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in catalog["models"]:
        if not isinstance(row, dict):
            continue
        model_id = str(row.get("id") or "").strip()
        if not model_id or model_id in seen:
            continue
        seen.add(model_id)
        item: dict[str, Any] = {
            "id": model_id,
            "name": str(row.get("name") or model_id).strip() or model_id,
            "source": "user",
            "auto_enabled": False,
            "supports_image": row.get("supports_image"),
            "supports_multimodal": row.get("supports_image"),
            "supports_audio": row.get("supports_audio"),
            "supports_video": row.get("supports_video"),
            "supports_tool_calling": row.get("supports_tool_calling"),
            "supports_agent_thinking": row.get("supports_agent_thinking"),
        }
        input_limit = row.get("input_token_limit")
        if isinstance(input_limit, int) and input_limit >= 1000:
            item["max_input_length"] = input_limit
            item["max_input_length_configured"] = True
        output_limit = row.get("output_token_limit")
        if isinstance(output_limit, int) and output_limit > 0:
            item["max_output_length"] = output_limit
            item["max_output_length_source"] = "adapter"
        multiplier = row.get("effective_credit_multiplier")
        if multiplier is not None:
            item["effective_credit_multiplier"] = str(multiplier)
            item["name"] = f"{item['name']} · ×{multiplier}"
        result.append(item)
    if not result:
        raise HubError("server_error_empty_catalog")
    return result


class HubClient:
    """Async HTTP client for Newdee Enterprise Hub auth, catalog, and usage."""

    def __init__(
        self,
        timeout: float = 30,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._timeout = httpx.Timeout(timeout, connect=min(timeout, 10))
        self._transport = transport

    @staticmethod
    def _status_error(status: int, *, credential: bool = False) -> HubError:
        if status in {401, 403} and not credential:
            return HubError("invalid_credentials")
        if credential and status in {403, 503}:
            return HubError("hub_byoc_disabled")
        if credential and status == 401:
            return HubError("invalid_credentials")
        return HubError(f"server_error_{status}")

    async def connect(
        self,
        base_url: str,
        username: str,
        password: str,
    ) -> HubConnectResult:
        base = normalize_base_url(base_url)
        account = str(username or "").strip()
        if not account or not password:
            raise HubError("invalid_credentials")
        try:
            async with httpx.AsyncClient(
                timeout=self._timeout,
                transport=self._transport,
            ) as http:
                login = await http.post(
                    f"{base}/api/auth/login",
                    json={"username": account, "password": password},
                )
                if login.status_code != 200:
                    raise self._status_error(login.status_code)
                try:
                    session_token = _require_string(login.json(), "token")
                except (ValueError, json.JSONDecodeError) as exc:
                    raise HubError("server_error_invalid_response") from exc

                credential = await http.post(
                    f"{base}/api/hub/my/model-credential",
                    headers={"Authorization": f"Bearer {session_token}"},
                )
                if credential.status_code != 200:
                    raise self._status_error(
                        credential.status_code,
                        credential=True,
                    )
                try:
                    credential_payload = credential.json()
                    model_url = normalize_base_url(
                        _require_string(credential_payload, "model_url"),
                    )
                    model_token = _require_string(credential_payload, "token")
                except (ValueError, json.JSONDecodeError) as exc:
                    raise HubError("server_error_invalid_response") from exc

                catalog_response = await http.get(
                    f"{model_url}/api/hub/model-runtime/catalog",
                    headers={"Authorization": f"Bearer {model_token}"},
                )
                if catalog_response.status_code != 200:
                    raise HubError(f"server_error_{catalog_response.status_code}")
                try:
                    catalog = catalog_response.json()
                    models_from_catalog(catalog)
                except (ValueError, json.JSONDecodeError) as exc:
                    raise HubError("server_error_invalid_catalog") from exc

                usage = await self._fetch_usage(http, base, session_token)
        except HubError:
            raise
        except (httpx.HTTPError, OSError) as exc:
            raise HubError("unreachable") from exc

        return HubConnectResult(
            connection=HubConnection(base, account, session_token),
            model_url=model_url,
            model_token=model_token,
            catalog=catalog,
            usage=usage,
        )

    async def usage(
        self,
        connection: HubConnection,
        *,
        raise_on_auth: bool = False,
    ) -> dict[str, Any] | None:
        try:
            async with httpx.AsyncClient(
                timeout=self._timeout,
                transport=self._transport,
            ) as http:
                return await self._fetch_usage(
                    http,
                    connection.base_url,
                    connection.session_token,
                    raise_on_auth=raise_on_auth,
                )
        except HubError:
            raise
        except (httpx.HTTPError, OSError):
            return None

    async def enterprise_mcp(
        self,
        connection: HubConnection,
    ) -> list[dict[str, Any]]:
        """Return MCP services currently authorized for this member."""
        try:
            async with httpx.AsyncClient(
                timeout=self._timeout,
                transport=self._transport,
            ) as http:
                response = await http.get(
                    f"{connection.base_url}{_ENTERPRISE_MCP_PATH}",
                    headers={
                        "Authorization": (
                            f"Bearer {connection.session_token}"
                        ),
                    },
                )
            if response.status_code in (401, 403):
                raise HubError("unauthorized")
            if response.status_code != 200:
                raise HubError(f"server_error_{response.status_code}")
            try:
                payload = response.json()
            except (ValueError, json.JSONDecodeError) as exc:
                raise HubError("server_error_invalid_response") from exc
            if not isinstance(payload, dict):
                raise HubError("server_error_invalid_response")
            items = payload.get("items")
            if not isinstance(items, list):
                raise HubError("server_error_invalid_response")
            return [
                item
                for item in items
                if isinstance(item, dict)
            ]
        except HubError:
            raise
        except (httpx.HTTPError, OSError) as exc:
            raise HubError("unreachable") from exc

    @staticmethod
    async def _fetch_usage(
        http: httpx.AsyncClient,
        base_url: str,
        session_token: str,
        *,
        raise_on_auth: bool = False,
    ) -> dict[str, Any] | None:
        response = await http.get(
            f"{base_url}/api/hub/me/usage",
            headers={"Authorization": f"Bearer {session_token}"},
        )
        if raise_on_auth and response.status_code in (401, 403):
            raise HubError("unauthorized")
        if response.status_code != 200:
            return None
        try:
            payload = response.json()
        except (ValueError, json.JSONDecodeError):
            return None
        return payload if isinstance(payload, dict) else None


def _write_json_atomic(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(path.parent, 0o700)
    except OSError:
        pass
    fd, temporary = tempfile.mkstemp(
        prefix=f".{path.stem}.",
        suffix=".tmp",
        dir=path.parent,
        text=True,
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False)
            handle.flush()
            os.fsync(handle.fileno())
        try:
            os.chmod(temporary, 0o600)
        except OSError:
            pass
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def load_connection(path: Path = STATE_PATH) -> HubConnection | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        return HubConnection(
            base_url=normalize_base_url(payload["base_url"]),
            username=str(payload["username"]),
            session_token=decrypt(str(payload["session_token"])),
        )
    except Exception:  # corrupt or undecryptable state is treated as signed out
        return None


def save_connection(connection: HubConnection, path: Path = STATE_PATH) -> None:
    _write_json_atomic(
        path,
        {
            "base_url": connection.base_url,
            "username": connection.username,
            "session_token": encrypt(connection.session_token),
        },
    )


def load_last_account(path: Path = LAST_ACCOUNT_PATH) -> LastAccount | None:
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        username = str(payload.get("username") or "").strip()
        if not username:
            return None
        return LastAccount(
            base_url=normalize_base_url(payload["base_url"]),
            username=username,
        )
    except Exception:
        return None


def save_last_account(
    base_url: str,
    username: str,
    path: Path = LAST_ACCOUNT_PATH,
) -> None:
    _write_json_atomic(
        path,
        {
            "base_url": normalize_base_url(base_url),
            "username": str(username or "").strip(),
        },
    )


def delete_connection(path: Path = STATE_PATH) -> None:
    path.unlink(missing_ok=True)


def delete_last_account(path: Path = LAST_ACCOUNT_PATH) -> None:
    path.unlink(missing_ok=True)


def _decode_saved_profile(raw: Any) -> SavedHubProfile | None:
    if not isinstance(raw, dict):
        return None
    try:
        base_url = normalize_base_url(raw.get("base_url") or "")
    except HubError:
        return None
    username = str(raw.get("username") or "").strip()
    encrypted_pw = raw.get("encrypted_password")
    password = ""
    if isinstance(encrypted_pw, str) and encrypted_pw:
        try:
            password = decrypt(encrypted_pw)
        except Exception:
            password = ""
    return SavedHubProfile(
        base_url=base_url,
        username=username,
        password=password,
    )


def load_saved_preferences(
    path: Path = SAVED_PROFILES_PATH,
    *,
    last_account_path: Path = LAST_ACCOUNT_PATH,
    state_path: Path = STATE_PATH,
) -> SavedHubPreferences:
    """Load saved Hub URLs and encrypted remember-me credentials."""
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            raise ValueError
        remember_account = bool(payload.get("remember_account", True))
        remember_password = bool(
            remember_account and payload.get("remember_password", False),
        )
        raw_last_url = payload.get("last_base_url")
        last_base_url: str | None = None
        if isinstance(raw_last_url, str) and raw_last_url.strip():
            try:
                last_base_url = normalize_base_url(raw_last_url)
            except HubError:
                last_base_url = None
        profiles: list[SavedHubProfile] = []
        seen_urls: set[str] = set()
        for row in payload.get("profiles") or []:
            parsed = _decode_saved_profile(row)
            if parsed is None or parsed.base_url in seen_urls:
                continue
            seen_urls.add(parsed.base_url)
            profiles.append(
                SavedHubProfile(
                    base_url=parsed.base_url,
                    username=parsed.username if remember_account else "",
                    password=parsed.password if remember_password else "",
                ),
            )
        if not last_base_url and profiles:
            last_base_url = profiles[0].base_url
        return SavedHubPreferences(
            remember_account=remember_account,
            remember_password=remember_password,
            last_base_url=last_base_url,
            profiles=tuple(profiles[:_MAX_SAVED_PROFILES]),
        )
    except Exception:
        seed_profiles: list[SavedHubProfile] = []
        seen_seed: set[str] = set()
        conn = load_connection(state_path)
        if conn is not None:
            seed_profiles.append(
                SavedHubProfile(base_url=conn.base_url, username=conn.username),
            )
            seen_seed.add(conn.base_url)
        last = load_last_account(last_account_path)
        if last is not None and last.base_url not in seen_seed:
            seed_profiles.append(
                SavedHubProfile(base_url=last.base_url, username=last.username),
            )
        return SavedHubPreferences(
            remember_account=True,
            remember_password=False,
            last_base_url=seed_profiles[0].base_url if seed_profiles else None,
            profiles=tuple(seed_profiles),
        )


def save_saved_preferences(
    base_url: str,
    username: str,
    password: str,
    *,
    remember_account: bool,
    remember_password: bool,
    path: Path = SAVED_PROFILES_PATH,
    last_account_path: Path = LAST_ACCOUNT_PATH,
) -> SavedHubPreferences:
    """Persist successful Hub server URL and optional encrypted credentials."""
    normalized_url = normalize_base_url(base_url)
    clean_user = str(username or "").strip() if remember_account else ""
    effective_remember_pw = bool(remember_account and remember_password)

    existing_rows: list[dict[str, Any]] = []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(raw, dict) and isinstance(raw.get("profiles"), list):
            existing_rows = [
                row
                for row in raw["profiles"]
                if isinstance(row, dict)
            ]
    except Exception:
        last = load_last_account(last_account_path)
        if last is not None:
            existing_rows = [
                {"base_url": last.base_url, "username": last.username},
            ]

    new_entry: dict[str, Any] = {
        "base_url": normalized_url,
        "username": clean_user,
    }
    if effective_remember_pw and password:
        new_entry["encrypted_password"] = encrypt(password)

    merged_rows: list[dict[str, Any]] = [new_entry]
    for row in existing_rows:
        parsed = _decode_saved_profile(row)
        if parsed is None or parsed.base_url == normalized_url:
            continue
        item: dict[str, Any] = {
            "base_url": parsed.base_url,
            "username": parsed.username if remember_account else "",
        }
        if effective_remember_pw and parsed.password:
            item["encrypted_password"] = encrypt(parsed.password)
        merged_rows.append(item)
        if len(merged_rows) >= _MAX_SAVED_PROFILES:
            break

    _write_json_atomic(
        path,
        {
            "remember_account": remember_account,
            "remember_password": effective_remember_pw,
            "last_base_url": normalized_url,
            "profiles": merged_rows,
        },
    )

    if remember_account and clean_user:
        save_last_account(normalized_url, clean_user, last_account_path)
    else:
        delete_last_account(last_account_path)

    return load_saved_preferences(
        path,
        last_account_path=last_account_path,
    )


def saved_preferences_payload(
    prefs: SavedHubPreferences | None = None,
) -> dict[str, Any]:
    resolved = prefs or load_saved_preferences()
    return {
        "rememberAccount": resolved.remember_account,
        "rememberPassword": resolved.remember_password,
        "savedProfiles": [
            {
                "baseUrl": item.base_url,
                "username": item.username,
                "password": item.password,
            }
            for item in resolved.profiles
        ],
    }


client = HubClient()
catalog_lock = asyncio.Lock()
current_scope: ContextVar[dict[str, Any] | None] = ContextVar(
    "enterprise_turn_scope",
    default=None,
)
turn_scopes: dict[str, dict[str, Any]] = {}
session_turn_accounting: dict[str, dict[str, Any]] = {}
catalog_identity: dict[str, Any] = {}


def _extract_usage_identity(payload: dict[str, Any]) -> dict[str, Any]:
    identity = payload.get("usage_identity") or {}
    return {
        key: identity[key]
        for key in ("hub_id", "user_id")
        if isinstance(identity, dict) and identity.get(key)
    }


def is_valid_submission_id(submission_id: str) -> bool:
    return bool(_SUBMISSION_RE.fullmatch(submission_id))


def is_valid_usage_ref(value: str) -> bool:
    return bool(_REF_RE.fullmatch(value))


async def refresh_catalog() -> None:
    """Refresh enterprise provider model list and usage identity from Hub."""
    global catalog_identity
    async with catalog_lock:
        manager = ProviderManager.get_instance()
        provider = manager.get_provider(PROVIDER_ID)
        if not provider or not provider.api_key or not load_connection():
            return
        base_url = provider.base_url.rstrip("/")
        if not base_url.endswith(_RUNTIME_SUFFIX):
            return
        origin = base_url[: -len(_RUNTIME_SUFFIX)]
        async with httpx.AsyncClient(timeout=15) as transport:
            response = await transport.get(
                origin + "/api/hub/model-runtime/catalog",
                headers={"Authorization": f"Bearer {provider.api_key}"},
            )
            if response.status_code in (401, 403):
                raise HubError("unauthorized")
            response.raise_for_status()
            payload = response.json()
            models = models_from_catalog(payload)
            extracted = _extract_usage_identity(payload)
            if extracted.get("hub_id") and extracted.get("user_id"):
                catalog_identity = extracted
        current = [
            (m.id, m.name, getattr(m, "effective_credit_multiplier", None))
            for m in provider.extra_models
        ]
        desired = [
            (m["id"], m["name"], m.get("effective_credit_multiplier"))
            for m in models
        ]
        if current != desired:
            await manager.update_provider_async(
                PROVIDER_ID,
                {"extra_models": models},
            )


async def sync_catalog_on_startup() -> None:
    """Best-effort catalog refresh during app startup."""
    try:
        await refresh_catalog()
    except Exception:
        logger.warning("Enterprise model catalog refresh unavailable")
    try:
        await sync_enterprise_mcp_for_default_workspace()
    except Exception:
        logger.warning("Enterprise MCP sync unavailable")


async def sync_enterprise_mcp_for_default_workspace() -> int:
    from ..app.workspace_registry import WorkspaceRegistry

    registry = WorkspaceRegistry()
    workspace = registry.agents.get("default")
    if workspace is None:
        return 0
    return await sync_enterprise_mcp(workspace)


def _enterprise_mcp_service(item: dict[str, Any]) -> dict[str, Any] | None:
    service_id = str(item.get("service_id") or "").strip()
    name = str(item.get("name") or "").strip()
    proxy_url = str(item.get("proxy_url") or "").strip()
    if not service_id or not name or not proxy_url.startswith("/"):
        return None
    allowed_tools = item.get("allowed_tools")
    if allowed_tools is not None:
        if not isinstance(allowed_tools, list) or any(
            not isinstance(tool, str) or not tool.strip()
            for tool in allowed_tools
        ):
            return None
        allowed_tools = [
            tool.strip() for tool in allowed_tools if tool.strip()
        ]
    if allowed_tools == []:
        allowed_tools = None
    revision = item.get("revision")
    if revision is not None and not isinstance(revision, int):
        return None
    return {
        "service_id": service_id,
        "name": name,
        "proxy_url": proxy_url,
        "allowed_tools": allowed_tools,
        "revision": revision,
    }


async def _save_enterprise_mcp_card(
    workspace: Any,
    connection: HubConnection,
    service: dict[str, Any],
) -> bool:
    from ..app.driver_config_service import DriverConfigService
    from ..app.mcp.schemas import MCPClientCreateRequest
    from ..drivers.adapters.mcp_card_builder import (
        build_mcp_credential_record,
        build_mcp_driver_card,
        mcp_credential_ref,
    )
    client_key = _ENTERPRISE_MCP_KEY_PREFIX + service["service_id"]
    driver_config = DriverConfigService(workspace)
    existing = None
    try:
        existing = await driver_config.load_card(
            client_key,
            protocol="mcp",
        )
    except Exception:
        existing = None
    request = MCPClientCreateRequest(
        name=service["name"],
        description="Managed by Newdee Enterprise Hub",
        transport="streamable_http",
        url=urljoin(connection.base_url, service["proxy_url"]),
        headers={
            "Authorization": f"Bearer {connection.session_token}",
        },
        tools=service["allowed_tools"],
    )
    existing_credential = (
        await driver_config.load_optional_credential(
            mcp_credential_ref(client_key),
        )
    )
    credential = build_mcp_credential_record(
        client_key,
        request,
        existing=existing_credential,
    )
    card = build_mcp_driver_card(
        client_key,
        request,
        credential.ref,
        credential_record=credential,
        existing=existing,
    )
    card.config = dict(card.config)
    card.config["managed_by"] = _ENTERPRISE_MCP_MANAGED_BY
    card.config["service_revision"] = service["revision"]
    if credential.secrets:
        await driver_config.credential_store.put(credential)
    else:
        await driver_config.credential_store.delete(credential.ref)
    await driver_config.save_card(card)
    return True


async def sync_enterprise_mcp(
    workspace: Any,
    connection: HubConnection | None = None,
) -> int:
    """Sync member-authorized enterprise MCP services to local Drivers."""
    from ..app.driver_config_service import DriverConfigService

    connection = connection or load_connection()
    if connection is None:
        return 0
    services = [
        service
        for service in (
            _enterprise_mcp_service(item)
            for item in await client.enterprise_mcp(connection)
        )
        if service is not None
    ]
    valid_ids = {service["service_id"] for service in services}
    driver_config = DriverConfigService(workspace)
    for card in await driver_config.list_cards(protocol="mcp"):
        if (
            card.config.get("managed_by") == _ENTERPRISE_MCP_MANAGED_BY
            and card.name.removeprefix(_ENTERPRISE_MCP_KEY_PREFIX)
            not in valid_ids
        ):
            await _delete_enterprise_mcp_card(workspace, card)
    for service in services:
        await _save_enterprise_mcp_card(workspace, connection, service)
    return len(services)


async def _delete_enterprise_mcp_cards(workspace: Any) -> int:
    from ..app.driver_config_service import DriverConfigService
    from ..drivers.contracts import iter_credential_refs

    driver_config = DriverConfigService(workspace)
    cards = await driver_config.list_cards(protocol="mcp")
    deleted = 0
    for card in cards:
        is_managed = card.config.get("managed_by") == _ENTERPRISE_MCP_MANAGED_BY
        if not is_managed and not card.name.startswith(
            _ENTERPRISE_MCP_KEY_PREFIX,
        ):
            continue
        store = driver_config.credential_store
        for ref in iter_credential_refs(card).values():
            if ref.ref and ref.ref.startswith("mcp/"):
                await store.delete(ref.ref)
        await driver_config.delete_driver_best_effort(card.name)
        deleted += 1
    return deleted


async def _delete_enterprise_mcp_card(workspace: Any, card: Any) -> None:
    """Delete a Hub-managed card and its local MCP credential."""
    from ..app.driver_config_service import DriverConfigService
    from ..drivers.contracts import iter_credential_refs

    driver_config = DriverConfigService(workspace)
    for ref in iter_credential_refs(card).values():
        if ref.ref and ref.ref.startswith("mcp/"):
            await driver_config.credential_store.delete(ref.ref)
    await driver_config.delete_driver_best_effort(card.name)


async def sync_enterprise_mcp_best_effort(
    workspace: Any,
    connection: HubConnection | None = None,
) -> int:
    """Refresh Hub-managed MCP clients without failing the caller."""
    try:
        return await sync_enterprise_mcp(workspace, connection)
    except Exception:
        logger.warning(
            "Enterprise MCP sync unavailable",
            exc_info=True,
        )
        return 0


def safe_status_payload(
    connection: HubConnection | None,
    usage: dict[str, Any] | None = None,
    last_account: LastAccount | None = None,
    preferences: SavedHubPreferences | None = None,
) -> dict[str, Any]:
    prefs = preferences or load_saved_preferences()
    pref_payload = saved_preferences_payload(prefs)
    if connection is None:
        fallback_url = (
            last_account.base_url
            if last_account
            else prefs.last_base_url
        )
        fallback_user = (
            last_account.username
            if last_account and prefs.remember_account
            else (
                prefs.profiles[0].username
                if prefs.remember_account and prefs.profiles
                else None
            )
        )
        return {
            "connected": False,
            "baseUrl": None,
            "username": None,
            "lastBaseUrl": fallback_url,
            "lastUsername": fallback_user,
            "usage": None,
            **pref_payload,
        }
    return {
        "connected": True,
        "baseUrl": connection.base_url,
        "username": connection.username,
        "lastBaseUrl": connection.base_url,
        "lastUsername": connection.username,
        "usage": usage,
        **pref_payload,
    }


async def _clear_expired_connection() -> None:
    global catalog_identity
    result = await disconnect_hub()
    if result is None:
        delete_connection()
        catalog_identity = {}
        turn_scopes.clear()


async def get_status(request: Any | None = None) -> dict[str, Any]:
    connection = load_connection()
    prefs = load_saved_preferences()
    if connection is None:
        return safe_status_payload(
            None,
            last_account=load_last_account(),
            preferences=prefs,
        )
    auth_invalid = False
    try:
        await refresh_catalog()
    except HubError as exc:
        if str(exc) == "unauthorized":
            auth_invalid = True
        else:
            logger.warning("Enterprise model catalog refresh unavailable")
    except Exception:
        logger.warning("Enterprise model catalog refresh unavailable")

    usage: dict[str, Any] | None = None
    if not auth_invalid:
        try:
            usage = await client.usage(connection, raise_on_auth=True)
        except HubError as exc:
            if str(exc) == "unauthorized":
                auth_invalid = True

    if auth_invalid:
        logger.warning(
            "Enterprise Hub session unauthorized; clearing connection",
        )
        await _clear_expired_connection()
        return safe_status_payload(
            None,
            last_account=load_last_account(),
            preferences=load_saved_preferences(),
        )

    payload = safe_status_payload(
        connection,
        usage,
        preferences=prefs,
    )
    enterprise_mcp_count = 0
    if request is not None:
        enterprise_mcp_count = await _sync_enterprise_mcp_for_request(
            request,
            connection,
        )
    payload["enterpriseMcp"] = {"count": enterprise_mcp_count}
    return payload


async def connect_hub(
    base_url: str,
    username: str,
    password: str,
    *,
    remember_account: bool = True,
    remember_password: bool = False,
    workspace: Any | None = None,
) -> dict[str, Any]:
    global catalog_identity
    result = await client.connect(base_url, username, password)
    manager = ProviderManager.get_instance()
    updated = await manager.update_provider_async(
        PROVIDER_ID,
        {
            "enabled": True,
            "base_url": f"{result.model_url.rstrip('/')}{_RUNTIME_SUFFIX}",
            "api_key": result.model_token,
            "extra_models": models_from_catalog(result.catalog),
        },
    )
    if not updated:
        raise HubError("provider_unavailable")
    save_connection(result.connection)
    saved = save_saved_preferences(
        result.connection.base_url,
        result.connection.username,
        password,
        remember_account=remember_account,
        remember_password=remember_password,
    )
    catalog_identity = _extract_usage_identity(result.catalog)
    enterprise_mcp_count = 0
    if workspace is not None:
        enterprise_mcp_count = await sync_enterprise_mcp_best_effort(
            workspace,
            result.connection,
        )
    logger.info("Enterprise Hub connected")
    return {
        "baseUrl": result.connection.base_url,
        "username": result.connection.username,
        "usage": result.usage,
        "enterpriseMcp": {"count": enterprise_mcp_count},
        **saved_preferences_payload(saved),
    }


async def disconnect_hub() -> dict[str, Any] | None:
    global catalog_identity
    manager = ProviderManager.get_instance()
    updated = await manager.update_provider_async(
        PROVIDER_ID,
        {
            "enabled": False,
            "base_url": "",
            "api_key": "",
            "extra_models": [],
        },
    )
    if not updated:
        return None
    delete_connection()
    catalog_identity = {}
    turn_scopes.clear()
    await _delete_enterprise_mcp_cards_for_manager()
    logger.info("Enterprise Hub disconnected")
    return {
        "ok": True,
        "enterpriseMcp": {"count": 0},
        **saved_preferences_payload(),
    }


async def _sync_enterprise_mcp_for_request(
    request: Any,
    connection: HubConnection,
) -> int:
    from ..app.agent_context import get_agent_for_request

    workspace = await get_agent_for_request(request)
    return await sync_enterprise_mcp_best_effort(workspace, connection)


async def _delete_enterprise_mcp_cards_for_manager() -> int:
    from ..app.workspace_registry import WorkspaceRegistry

    registry = WorkspaceRegistry()
    deleted = 0
    for workspace in registry.agents.values():
        deleted += await _delete_enterprise_mcp_cards(workspace)
    return deleted


def _prune_turn_scopes(keep_submission: str) -> None:
    if len(turn_scopes) <= 500:
        return
    for key in list(turn_scopes):
        if key != keep_submission and not turn_scopes[key]["running_turns"]:
            del turn_scopes[key]
            break


def pop_turn_accounting_for_session(session_id: str) -> dict[str, Any] | None:
    """Return and consume enterprise accounting metadata for a finished turn."""
    if not session_id:
        return None
    return session_turn_accounting.pop(session_id, None)


def clear_turn_accounting_for_session(session_id: str) -> None:
    """Discard staged enterprise accounting metadata on turn start or cancel."""
    if session_id:
        session_turn_accounting.pop(session_id, None)


class EnterpriseBeginTurnHook(LifecycleHook):
    """Attach conversation and turn accounting metadata for Enterprise Hub calls."""

    name = "enterprise_begin_turn"
    phase = Phase.PRE_AGENT_BUILD
    priority = 10

    async def run(self, ctx: HookContext) -> HookResult:
        session_id = getattr(ctx, "session_id", "") or ""
        clear_turn_accounting_for_session(session_id)
        request_context = getattr(ctx.request, "request_context", None)
        submission = (
            request_context.get("usage_submission_id")
            if isinstance(request_context, dict)
            else None
        )
        if not isinstance(submission, str) or not is_valid_submission_id(
            submission,
        ):
            return HookResult()
        connection = load_connection()
        if not connection:
            return HookResult()
        if not (
            catalog_identity.get("hub_id")
            and catalog_identity.get("user_id")
        ):
            try:
                await refresh_catalog()
            except Exception:
                return HookResult()
        if not (
            catalog_identity.get("hub_id")
            and catalog_identity.get("user_id")
        ):
            return HookResult()
        conversation = hashlib.sha256(
            (
                f"{connection.base_url}:"
                f"{catalog_identity.get('user_id')}:"
                f"{ctx.agent_id}:{ctx.session_id}"
            ).encode(),
        ).hexdigest()
        scope: dict[str, Any] = {
            "schema_version": 2,
            "conversation_key": conversation,
            "turn_id": submission,
            "hub_bindings": [dict(catalog_identity)],
            "running_calls": 0,
            "running_turns": 1,
            "calls": [],
            "connection": connection,
            "session_id": session_id,
        }
        turn_scopes[submission] = scope
        _prune_turn_scopes(submission)
        ctx.extras["enterprise_scope_token"] = current_scope.set(scope)
        return HookResult()


class EnterpriseEndTurnHook(LifecycleHook):
    """Finalize turn scope and reset ContextVar at the end of a turn."""

    name = "enterprise_end_turn"
    phase = Phase.FINALLY
    priority = 90

    async def run(self, ctx: HookContext) -> HookResult:
        scope = current_scope.get()
        if scope:
            scope["running_turns"] = 0
            scope["running_calls"] = 0
            session_id = scope.get("session_id")
            if (
                session_id
                and scope.get("calls")
                and scope.get("hub_bindings")
            ):
                if len(session_turn_accounting) >= 500:
                    oldest_key = next(iter(session_turn_accounting))
                    session_turn_accounting.pop(oldest_key, None)
                session_turn_accounting[session_id] = {
                    "schema_version": scope["schema_version"],
                    "conversation_key": scope["conversation_key"],
                    "turn_id": scope["turn_id"],
                    "hub_bindings": [dict(b) for b in scope["hub_bindings"]],
                }
        token = ctx.extras.pop("enterprise_scope_token", None)
        if token is not None:
            current_scope.reset(token)
        return HookResult()
