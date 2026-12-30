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
from dataclasses import dataclass, field
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import tempfile
from types import SimpleNamespace
from typing import Any, Literal
from urllib.parse import urlsplit, urlunsplit

import httpx

from ..constant import WORKING_DIR
from ..drivers.constants import ENTERPRISE_HUB_MCP_OWNER
from ..hooks.base import LifecycleHook
from ..providers.model_info import ModelInfo
from ..providers.provider_manager import ProviderManager
from ..providers.thinking import ThinkingControl
from ..runtime.hooks import HookContext, HookResult
from ..runtime.phases import Phase
from ..security.secret_store import decrypt, encrypt
from .personal_license import (
    PersonalLicenseClaims,
    PersonalLicenseError,
    build_personal_request,
    extract_invite_code,
    verify_personal_invite_code,
)

PLUGIN_ID = "newdee-enterprise-hub"
PROVIDER_ID = "newdee-enterprise-hub"
_ENTERPRISE_MCP_PROXY_PATH = "/api/hub/enterprise-mcp/"
_ENTERPRISE_MCP_PATH = "/api/hub/my/enterprise-mcp"
_ENTERPRISE_MCP_KEY_PREFIX = "enterprise-hub-"
STATE_PATH = WORKING_DIR / "plugin-data" / PLUGIN_ID / "connection.json"
LAST_ACCOUNT_PATH = STATE_PATH.with_name("last_account.json")
SAVED_PROFILES_PATH = STATE_PATH.with_name("saved_profiles.json")
PERSONAL_STATE_PATH = STATE_PATH.with_name("personal_mode.json")
PERSONAL_LICENSE_PATH = STATE_PATH.with_name("personal_license.json")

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
    session_token: str = field(repr=False)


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
        control = row.get("thinking_control")
        if isinstance(control, dict):
            try:
                item["thinking_control"] = ThinkingControl.model_validate(
                    control,
                ).model_dump()
            except ValueError:
                pass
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
            if not isinstance(items, list) or any(
                not isinstance(item, dict) for item in items
            ):
                raise HubError("server_error_invalid_response")
            return items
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


def load_connection(path: Path | None = None) -> HubConnection | None:
    path = path or STATE_PATH
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        return HubConnection(
            base_url=normalize_base_url(payload["base_url"]),
            username=str(payload["username"]),
            session_token=decrypt(str(payload["session_token"])),
        )
    except Exception:  # corrupt or undecryptable state is treated as signed out
        return None


def save_connection(connection: HubConnection, path: Path | None = None) -> None:
    path = path or STATE_PATH
    _write_json_atomic(
        path,
        {
            "base_url": connection.base_url,
            "username": connection.username,
            "session_token": encrypt(connection.session_token),
        },
    )


def load_last_account(path: Path | None = None) -> LastAccount | None:
    path = path or LAST_ACCOUNT_PATH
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
    path: Path | None = None,
) -> None:
    path = path or LAST_ACCOUNT_PATH
    _write_json_atomic(
        path,
        {
            "base_url": normalize_base_url(base_url),
            "username": str(username or "").strip(),
        },
    )


def delete_connection(path: Path | None = None) -> None:
    path = path or STATE_PATH
    path.unlink(missing_ok=True)


def delete_last_account(path: Path | None = None) -> None:
    path = path or LAST_ACCOUNT_PATH
    path.unlink(missing_ok=True)


def load_personal_mode(path: Path | None = None) -> bool:
    path = path or PERSONAL_STATE_PATH
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        return bool(isinstance(payload, dict) and payload.get("active"))
    except Exception:
        return False


def save_personal_mode(path: Path | None = None) -> None:
    path = path or PERSONAL_STATE_PATH
    _write_json_atomic(path, {"active": True})


def delete_personal_mode(path: Path | None = None) -> None:
    path = path or PERSONAL_STATE_PATH
    path.unlink(missing_ok=True)


def load_personal_license(
    path: Path | None = None,
) -> PersonalLicenseClaims | None:
    path = path or PERSONAL_LICENSE_PATH
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        token = decrypt(str(payload["token"]))
        return verify_personal_invite_code(token, allow_expired=True)
    except Exception:
        return None


def save_personal_license(
    invite_code: str,
    path: Path | None = None,
) -> None:
    path = path or PERSONAL_LICENSE_PATH
    compact = extract_invite_code(invite_code)
    _write_json_atomic(path, {"token": encrypt(compact)})


def delete_personal_license(path: Path | None = None) -> None:
    path = path or PERSONAL_LICENSE_PATH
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
    path: Path | None = None,
    *,
    last_account_path: Path | None = None,
    state_path: Path | None = None,
) -> SavedHubPreferences:
    path = path or SAVED_PROFILES_PATH
    last_account_path = last_account_path or LAST_ACCOUNT_PATH
    state_path = state_path or STATE_PATH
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
    path: Path | None = None,
    last_account_path: Path | None = None,
) -> SavedHubPreferences:
    path = path or SAVED_PROFILES_PATH
    last_account_path = last_account_path or LAST_ACCOUNT_PATH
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
hub_connection_lock = asyncio.Lock()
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


async def refresh_catalog() -> tuple[list[dict[str, Any]], bool]:
    """Refresh enterprise provider model list and usage identity from Hub.

    Returns the remote catalog models and whether local provider state changed.
    Models the user explicitly disabled stay disabled across refreshes.
    """
    global catalog_identity
    async with catalog_lock:
        manager = ProviderManager.get_instance()
        provider = manager.get_provider(PROVIDER_ID)
        if not provider or not provider.api_key or not load_connection():
            return [], False
        base_url = provider.base_url.rstrip("/")
        if not base_url.endswith(_RUNTIME_SUFFIX):
            return [], False
        origin = base_url[: -len(_RUNTIME_SUFFIX)]
        try:
            async with httpx.AsyncClient(timeout=15) as transport:
                response = await transport.get(
                    origin + "/api/hub/model-runtime/catalog",
                    headers={"Authorization": f"Bearer {provider.api_key}"},
                )
                if response.status_code in (401, 403):
                    raise HubError("unauthorized")
                if response.status_code != 200:
                    raise HubError(f"server_error_{response.status_code}")
                payload = response.json()
                models = models_from_catalog(payload)
        except HubError:
            raise
        except (httpx.HTTPError, OSError) as exc:
            raise HubError("unreachable") from exc
        except (ValueError, json.JSONDecodeError) as exc:
            raise HubError("server_error_invalid_catalog") from exc
        extracted = _extract_usage_identity(payload)
        if extracted.get("hub_id") and extracted.get("user_id"):
            catalog_identity = extracted

        local_controls = {
            m.id: (m.thinking_control.model_dump() if m.thinking_control else None)
            for m in provider.extra_models + provider.discovered_models
        }
        merged_models = [
            {
                **m,
                "thinking_control": m.get("thinking_control")
                or local_controls.get(m["id"]),
            }
            for m in models
        ]
        enabled_ids = {m.id for m in provider.extra_models}
        disabled_ids = {m.id for m in provider.discovered_models}
        desired_ids = {m["id"] for m in merged_models}
        desired_enabled = [
            m
            for m in merged_models
            if m["id"] in enabled_ids or m["id"] not in disabled_ids
        ]
        desired_disabled = [
            m
            for m in merged_models
            if m["id"] not in {row["id"] for row in desired_enabled}
        ]
        current = [
            (
                m.id,
                m.name,
                getattr(m, "effective_credit_multiplier", None),
                m.thinking_control.model_dump() if m.thinking_control else None,
            )
            for m in provider.extra_models
        ]
        current_disabled = {m.id for m in provider.discovered_models}
        enabled_rows = [
            (
                m["id"],
                m["name"],
                m.get("effective_credit_multiplier"),
                m.get("thinking_control"),
            )
            for m in desired_enabled
        ]
        desired_disabled_ids = (
            {m["id"] for m in desired_disabled}
            | (current_disabled - desired_ids)
        )
        if current == enabled_rows and current_disabled == desired_disabled_ids:
            return merged_models, False
        provider.discovered_models = [
            ModelInfo.model_validate(m) for m in desired_disabled
        ]
        await manager.update_provider_async(
            PROVIDER_ID,
            {"extra_models": desired_enabled},
        )
        return merged_models, True


async def sync_catalog_on_startup(registry: Any = None) -> None:
    """Refresh the catalog and reconcile the running workspaces."""
    if registry is not None and registry.agents:
        workspace = next(iter(registry.agents.values()))
        await refresh_enterprise_mcp(workspace, registry, all_loaded=True)
    try:
        await refresh_catalog()
    except Exception:
        logger.warning("Enterprise model catalog refresh unavailable")


def _enterprise_mcp_service(item: dict[str, Any]) -> dict[str, Any]:
    service_id = str(item.get("service_id") or "").strip()
    name = str(item.get("name") or "").strip()
    description = item.get("description")
    proxy_url = str(item.get("proxy_url") or "").strip()
    if (
        not _REF_RE.fullmatch(service_id)
        or not name
        or proxy_url != _ENTERPRISE_MCP_PROXY_PATH + service_id
    ):
        raise HubError("server_error_invalid_response")
    allowed_tools = item.get("allowed_tools")
    if allowed_tools is not None:
        if not isinstance(allowed_tools, list) or any(
            not isinstance(tool, str) or not tool.strip()
            for tool in allowed_tools
        ):
            raise HubError("server_error_invalid_response")
        allowed_tools = [tool.strip() for tool in allowed_tools]
    if allowed_tools == []:
        allowed_tools = None
    revision = item.get("revision")
    if revision is not None and not isinstance(revision, int):
        raise HubError("server_error_invalid_response")
    return {
        "service_id": service_id,
        "name": name,
        "description": description.strip() if isinstance(description, str) else "",
        "proxy_url": proxy_url,
        "allowed_tools": allowed_tools,
        "revision": revision,
    }


async def _save_enterprise_mcp_card(
    driver_config: Any,
    connection: HubConnection,
    service: dict[str, Any],
) -> bool:
    from ..app.mcp.schemas import MCPClientCreateRequest
    from ..drivers.adapters.mcp_card_builder import (
        build_mcp_credential_record,
        build_mcp_driver_card,
        mcp_credential_ref,
    )

    client_key = _ENTERPRISE_MCP_KEY_PREFIX + service["service_id"]
    stored_path = await driver_config.card_store.stored_path(client_key)
    existing = None
    if stored_path is not None:
        existing = await driver_config.card_store.load_path(stored_path)
        if existing.protocol != "mcp" or not _is_enterprise_mcp_card(existing):
            return False
    request = MCPClientCreateRequest(
        name=service["name"],
        description=service["description"],
        enabled=existing.enabled if existing else False,
        transport="streamable_http",
        url=connection.base_url + service["proxy_url"],
        headers={"Authorization": f"Bearer {connection.session_token}"},
        tools=service["allowed_tools"],
    )
    previous_credential = await driver_config.load_optional_credential(
        mcp_credential_ref(client_key),
    )
    credential = build_mcp_credential_record(
        client_key,
        request,
        existing=previous_credential,
    )
    card = build_mcp_driver_card(
        client_key,
        request,
        credential.ref,
        credential_record=credential,
    )
    card.config["managed_by"] = ENTERPRISE_HUB_MCP_OWNER
    card.config["service_revision"] = service["revision"]
    if existing is not None:
        card.policy = existing.policy
    elif not await driver_config.save_card_if_absent(card):
        return False

    credential_changed = (
        previous_credential is None
        or previous_credential.secrets != credential.secrets
    )
    if credential_changed:
        await driver_config.credential_store.put(credential)
    if existing is None or card != existing:
        await driver_config.save_card(card)
    elif credential_changed:
        await driver_config.reload_driver_best_effort(card.name)
    return True


def _is_enterprise_mcp_card(card: Any) -> bool:
    return card.config.get("managed_by") == ENTERPRISE_HUB_MCP_OWNER


async def _delete_enterprise_mcp_card(driver_config: Any, card: Any) -> None:
    from ..drivers.adapters.mcp_card_builder import mcp_credential_ref

    await driver_config.credential_store.delete(mcp_credential_ref(card.name))
    await driver_config.delete_driver_best_effort(card.name)


async def _sync_enterprise_mcp(
    workspace: Any,
    connection: HubConnection | None,
    registry: Any = None,
    *,
    all_loaded: bool = False,
) -> int:
    items = await client.enterprise_mcp(connection) if connection else []
    services = [_enterprise_mcp_service(item) for item in items]
    keys = {
        _ENTERPRISE_MCP_KEY_PREFIX + service["service_id"]
        for service in services
    }
    if len(keys) != len(services):
        raise HubError("server_error_invalid_response")

    target = workspace.workspace_dir.resolve()
    loaded = (
        {item.workspace_dir.resolve() for item in registry.agents.values()}
        if all_loaded and registry is not None
        else set()
    )
    count = await _reconcile_enterprise_mcp(
        workspace,
        keys,
        services,
        connection,
    )
    if registry is not None:
        for other in await _enterprise_mcp_workspaces(registry):
            path = other.workspace_dir.resolve()
            if path != target:
                await _reconcile_enterprise_mcp(
                    other,
                    keys,
                    services if path in loaded else [],
                    connection,
                )
    return count


async def _reconcile_enterprise_mcp(
    workspace: Any,
    keys: set[str],
    services: list[dict[str, Any]],
    connection: HubConnection | None,
) -> int:
    from ..app.driver_config_service import DriverConfigService

    driver_config = DriverConfigService(workspace)
    for card in await driver_config.list_cards(protocol="mcp"):
        if _is_enterprise_mcp_card(card) and card.name not in keys:
            await _delete_enterprise_mcp_card(driver_config, card)
    if connection is None:
        return 0
    count = 0
    for service in services:
        if await _save_enterprise_mcp_card(driver_config, connection, service):
            count += 1
    return count


async def sync_enterprise_mcp(
    workspace: Any,
    connection: HubConnection | None = None,
    registry: Any = None,
    *,
    all_loaded: bool = False,
) -> int:
    """Reconcile the current connection, including any signed-out leftovers."""
    async with hub_connection_lock:
        current = load_connection()
        if connection is not None and connection != current:
            return 0
        return await _sync_enterprise_mcp(
            workspace,
            current,
            registry,
            all_loaded=all_loaded,
        )


async def sync_enterprise_mcp_best_effort(
    workspace: Any,
    connection: HubConnection | None = None,
    registry: Any = None,
) -> int:
    try:
        return await sync_enterprise_mcp(workspace, connection, registry)
    except Exception:
        logger.warning("Enterprise MCP sync unavailable")
        return 0


async def _enterprise_mcp_workspaces(registry: Any) -> list[Any]:
    from ..config.utils import get_agent_dirs

    loaded = {
        workspace.workspace_dir.resolve(): workspace
        for workspace in registry.agents.values()
    }
    for path in await asyncio.to_thread(get_agent_dirs):
        loaded.setdefault(path.resolve(), SimpleNamespace(workspace_dir=path))
    return list(loaded.values())


async def _clear_managed_mcp(registry: Any) -> None:
    if registry is not None:
        for workspace in await _enterprise_mcp_workspaces(registry):
            await _reconcile_enterprise_mcp(workspace, set(), [], None)


async def refresh_enterprise_mcp(
    workspace: Any,
    registry: Any,
    *,
    all_loaded: bool = False,
) -> Literal["ready", "disconnected", "unavailable", "account_changed"]:
    """Refresh MCP independently of the Hub model and credit endpoints."""
    connection = load_connection()
    status: Literal["ready", "disconnected", "unavailable"] = (
        "ready" if connection is not None else "disconnected"
    )
    try:
        await sync_enterprise_mcp(
            workspace,
            connection,
            registry,
            all_loaded=all_loaded,
        )
    except HubError as exc:
        if str(exc) == "unauthorized" and connection is not None:
            await _clear_expired_connection(connection, registry)
            return (
                "disconnected"
                if load_connection() is None
                else "account_changed"
            )
        status = "unavailable"
    except Exception:
        logger.warning("Enterprise MCP sync unavailable")
        status = "unavailable"
    if load_connection() != connection:
        return "account_changed"
    return status


def safe_status_payload(
    connection: HubConnection | None,
    usage: dict[str, Any] | None = None,
    last_account: LastAccount | None = None,
    preferences: SavedHubPreferences | None = None,
    *,
    personal_mode: bool = False,
    personal_license: PersonalLicenseClaims | None = None,
) -> dict[str, Any]:
    prefs = preferences or load_saved_preferences()
    pref_payload = saved_preferences_payload(prefs)
    license_payload = (
        personal_license.to_status_dict()
        if personal_license is not None
        else None
    )
    effective_personal = bool(
        personal_mode
        and connection is None
        and personal_license is not None
        and not personal_license.is_expired
    )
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
            "personalMode": effective_personal,
            "personalLicense": license_payload,
            "baseUrl": None,
            "username": None,
            "lastBaseUrl": fallback_url,
            "lastUsername": fallback_user,
            "usage": None,
            **pref_payload,
        }
    return {
        "connected": True,
        "personalMode": False,
        "personalLicense": license_payload,
        "baseUrl": connection.base_url,
        "username": connection.username,
        "lastBaseUrl": connection.base_url,
        "lastUsername": connection.username,
        "usage": usage,
        **pref_payload,
    }


async def _clear_expired_connection(
    connection: HubConnection,
    registry: Any,
) -> None:
    async with hub_connection_lock:
        if load_connection() == connection:
            await _disconnect_hub(registry, expired=True)


async def get_status(request: Any | None = None) -> dict[str, Any]:
    connection = load_connection()
    prefs = load_saved_preferences()
    license_claims = load_personal_license()
    if connection is None:
        personal_active = load_personal_mode()
        if personal_active and (
            license_claims is None or license_claims.is_expired
        ):
            delete_personal_mode()
            personal_active = False
        return safe_status_payload(
            None,
            last_account=load_last_account(),
            preferences=prefs,
            personal_mode=personal_active,
            personal_license=license_claims,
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
        registry = _workspace_registry(request)
        await _clear_expired_connection(connection, registry)
        return safe_status_payload(
            load_connection(),
            last_account=load_last_account(),
            preferences=load_saved_preferences(),
            personal_license=load_personal_license(),
        )

    enterprise_mcp_count = 0
    if request is not None:
        enterprise_mcp_count = await _sync_enterprise_mcp_for_request(
            request,
            connection,
        )
    current = load_connection()
    if current != connection:
        return safe_status_payload(
            current,
            last_account=load_last_account(),
            preferences=load_saved_preferences(),
            personal_license=load_personal_license(),
            personal_mode=load_personal_mode(),
        )
    payload = safe_status_payload(
        connection, usage, preferences=prefs, personal_license=license_claims,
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
    registry: Any = None,
) -> dict[str, Any]:
    result = await client.connect(base_url, username, password)
    async with hub_connection_lock:
        return await _connect_hub(
            result,
            password,
            remember_account,
            remember_password,
            workspace,
            registry,
        )


async def _connect_hub(
    result: HubConnectResult,
    password: str,
    remember_account: bool,
    remember_password: bool,
    workspace: Any,
    registry: Any,
) -> dict[str, Any]:
    global catalog_identity
    if load_connection() != result.connection:
        await _clear_managed_mcp(registry)
        turn_scopes.clear()
        session_turn_accounting.clear()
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
    delete_personal_mode()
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
        try:
            enterprise_mcp_count = await _sync_enterprise_mcp(
                workspace,
                result.connection,
                registry,
                all_loaded=True,
            )
        except Exception:
            logger.warning("Enterprise MCP sync unavailable")
    logger.info("Enterprise Hub connected")
    return {
        "baseUrl": result.connection.base_url,
        "username": result.connection.username,
        "usage": result.usage,
        "enterpriseMcp": {"count": enterprise_mcp_count},
        **saved_preferences_payload(saved),
    }


async def disconnect_hub(registry: Any = None) -> dict[str, Any] | None:
    async with hub_connection_lock:
        return await _disconnect_hub(registry)


async def _disconnect_hub(
    registry: Any,
    *,
    expired: bool = False,
) -> dict[str, Any] | None:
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
    if not updated and not expired:
        return None
    delete_connection()
    delete_personal_mode()
    catalog_identity = {}
    turn_scopes.clear()
    session_turn_accounting.clear()
    await _clear_managed_mcp(registry)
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

    try:
        workspace = await get_agent_for_request(request)
    except Exception:
        logger.warning("Enterprise MCP workspace unavailable")
        return 0
    return await sync_enterprise_mcp_best_effort(
        workspace,
        connection,
        _workspace_registry(request),
    )


def _workspace_registry(request: Any) -> Any:
    if request is None:
        return None
    return getattr(request.app.state, "multi_agent_manager", None)


def create_personal_request(
    company: str,
    username: str,
    phone: str,
) -> dict[str, Any]:
    """Build a device-bound activation request code & downloadable file."""
    try:
        artifact = build_personal_request(company, username, phone)
    except PersonalLicenseError as exc:
        raise HubError(str(exc)) from exc
    return {
        "requestCode": artifact.request_code,
        "filename": artifact.filename,
        "fileContent": artifact.file_content,
        "deviceIdPreview": artifact.device_id_preview,
        "createdAt": artifact.created_at,
    }


def activate_personal(invite_code: str) -> dict[str, Any]:
    """Validate and persist a personal invite code without entering chat yet."""
    raw_code = str(invite_code or "").strip()
    if not raw_code:
        raise HubError("invalid_invite_code")
    try:
        claims = verify_personal_invite_code(raw_code)
    except PersonalLicenseError as exc:
        raise HubError(str(exc)) from exc
    save_personal_license(raw_code)
    logger.info("Personal device license activated")
    return safe_status_payload(
        load_connection(),
        last_account=load_last_account(),
        preferences=load_saved_preferences(),
        personal_mode=False,
        personal_license=claims,
    )


async def connect_personal(invite_code: str | None = None, registry: Any = None) -> dict[str, Any]:
    """Activate or enter personal mode using an offline Ed25519 invite code."""
    raw_code = str(invite_code or "").strip()
    if raw_code:
        try:
            claims = verify_personal_invite_code(raw_code)
        except PersonalLicenseError as exc:
            raise HubError(str(exc)) from exc
        save_personal_license(raw_code)
    else:
        claims = load_personal_license()
        if claims is None:
            raise HubError("personal_license_missing")
        if claims.is_expired:
            raise HubError("invite_code_expired")

    async with hub_connection_lock:
        if load_connection() is not None:
            await _disconnect_hub(registry, expired=True)
        else:
            manager = ProviderManager.get_instance()
            provider = manager.get_provider(PROVIDER_ID)
            if provider and provider.enabled and await _disconnect_hub(registry) is None:
                raise HubError("provider_unavailable")
        save_personal_mode()
    logger.info("Personal mode activated")
    return safe_status_payload(
        None,
        last_account=load_last_account(),
        preferences=load_saved_preferences(),
        personal_mode=True,
        personal_license=claims,
    )


async def disconnect_personal() -> dict[str, Any]:
    """Exit personal mode session while preserving local offline license."""
    delete_personal_mode()
    logger.info("Personal mode deactivated")
    return {
        "ok": True,
        **safe_status_payload(
            None,
            last_account=load_last_account(),
            preferences=load_saved_preferences(),
            personal_mode=False,
            personal_license=load_personal_license(),
        ),
    }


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
