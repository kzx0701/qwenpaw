# -*- coding: utf-8 -*-
"""Unit tests for built-in Newdee Enterprise Hub service, provider, and migration."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
import httpx
import pytest

from qwenpaw.app.routers import plugins as plugins_router
from qwenpaw.app.routers.enterprise_hub import router as enterprise_hub_router
from qwenpaw.plugins.loader import PluginLoader
from qwenpaw.providers.enterprise_hub_provider import EnterpriseHubProvider
from qwenpaw.providers.provider_catalog import BUILTIN_PROVIDERS
from qwenpaw.providers.provider_manager import ProviderManager
from qwenpaw.runtime.hooks import HookContext
from qwenpaw.services import enterprise_hub


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("hub.example.com", "https://hub.example.com"),
        ("https://hub.example.com/", "https://hub.example.com"),
        ("http://192.168.1.9:8088", "http://192.168.1.9:8088"),
    ],
)
def test_normalize_base_url(raw: str, expected: str) -> None:
    assert enterprise_hub.normalize_base_url(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "ftp://hub.example.com",
        "https://user:pass@hub.example.com",
        "not a url",
    ],
)
def test_normalize_base_url_rejects_unsafe_values(raw: str) -> None:
    with pytest.raises(enterprise_hub.HubError, match="invalid_url"):
        enterprise_hub.normalize_base_url(raw)


def test_models_from_catalog_maps_capabilities_and_deduplicates() -> None:
    models = enterprise_hub.models_from_catalog(
        {
            "models": [
                {
                    "id": "enterprise-chat",
                    "name": "Enterprise Chat",
                    "supports_image": True,
                    "supports_tool_calling": True,
                    "input_token_limit": 32768,
                    "output_token_limit": 4096,
                    "effective_credit_multiplier": "1.5",
                },
                {"id": "enterprise-chat", "name": "duplicate"},
            ],
        },
    )
    assert len(models) == 1
    assert models[0]["id"] == "enterprise-chat"
    assert models[0]["supports_multimodal"] is True
    assert models[0]["max_input_length"] == 32768
    assert models[0]["max_output_length"] == 4096
    assert models[0]["effective_credit_multiplier"] == "1.5"


async def test_connect_uses_control_and_model_credentials_separately() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path == "/api/auth/login":
            assert json.loads(request.content) == {
                "username": "member",
                "password": "one-time-password",
            }
            return httpx.Response(200, json={"token": "session-secret"})
        if request.url.path == "/api/hub/my/model-credential":
            assert request.headers["Authorization"] == "Bearer session-secret"
            return httpx.Response(
                200,
                json={
                    "model_url": "https://gateway.example.com",
                    "token": "model-secret",
                },
            )
        if request.url.path == "/api/hub/model-runtime/catalog":
            assert request.headers["Authorization"] == "Bearer model-secret"
            return httpx.Response(
                200,
                json={"models": [{"id": "m1", "name": "M1"}]},
            )
        if request.url.path == "/api/hub/me/usage":
            assert request.headers["Authorization"] == "Bearer session-secret"
            return httpx.Response(
                200,
                json={"member": {}, "organization_blocked": False},
            )
        raise AssertionError(request.url)

    client = enterprise_hub.HubClient(transport=httpx.MockTransport(handler))
    result = await client.connect(
        "https://hub.example.com/",
        " member ",
        "one-time-password",
    )
    assert result.connection.username == "member"
    assert result.connection.session_token == "session-secret"
    assert result.model_token == "model-secret"
    assert len(requests) == 4


def test_connection_state_is_encrypted_and_contains_no_password(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    path = tmp_path / "connection.json"
    monkeypatch.setattr(enterprise_hub, "encrypt", lambda value: f"ENC:{value}")
    monkeypatch.setattr(
        enterprise_hub,
        "decrypt",
        lambda value: value.removeprefix("ENC:"),
    )
    connection = enterprise_hub.HubConnection(
        "https://hub.example.com",
        "member",
        "session-secret",
    )
    enterprise_hub.save_connection(connection, path)
    content = path.read_text(encoding="utf-8")
    assert "session-secret" in content
    assert "password" not in content
    assert json.loads(content)["session_token"].startswith("ENC:")
    assert enterprise_hub.load_connection(path) == connection


def test_last_account_persists_url_and_username_without_secrets(
    tmp_path: Path,
) -> None:
    account_path = tmp_path / "last_account.json"
    enterprise_hub.save_last_account(
        "https://hub.example.com/",
        " byoc-smoke ",
        account_path,
    )
    loaded = enterprise_hub.load_last_account(account_path)
    assert loaded == enterprise_hub.LastAccount(
        base_url="https://hub.example.com",
        username="byoc-smoke",
    )
    raw = json.loads(account_path.read_text(encoding="utf-8"))
    assert set(raw.keys()) == {"base_url", "username"}


def test_builtin_provider_and_discovery_policy() -> None:
    provider = next(
        (
            item
            for item in BUILTIN_PROVIDERS
            if item.id == enterprise_hub.PROVIDER_ID
        ),
        None,
    )
    assert isinstance(provider, EnterpriseHubProvider)
    assert provider.discovery_strategy == "unsupported"
    assert provider.model_sync_mode == "disabled"
    assert provider.get_default_models() == []


async def test_turn_hooks_attach_headers_and_reset_scope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    enterprise_hub.turn_scopes.clear()
    monkeypatch.setattr(
        enterprise_hub,
        "catalog_identity",
        {"hub_id": "hub-1", "user_id": "user-1"},
    )
    conn = enterprise_hub.HubConnection(
        "https://hub.example.com",
        "member",
        "session-secret",
    )
    monkeypatch.setattr(enterprise_hub, "load_connection", lambda: conn)

    class FakeRequest:
        request_context = {"usage_submission_id": "a" * 32}

    ctx = HookContext(
        agent_id="default",
        session_id="sess-1",
        root_session_id="sess-1",
        root_agent_id="default",
        workspace_dir=Path("/tmp"),
        workspace=None,
        app_services=None,
        request=FakeRequest(),
    )

    begin = enterprise_hub.EnterpriseBeginTurnHook()
    end = enterprise_hub.EnterpriseEndTurnHook()
    provider = EnterpriseHubProvider(
        id=enterprise_hub.PROVIDER_ID,
        name="Newdee Enterprise Hub",
        base_url="https://hub.example.com/api/hub/model-runtime/v1",
        api_key="model-secret",
    )

    await begin.run(ctx)
    prepared = provider.prepare_request("m1", "openai", {})
    headers = prepared.get("extra_headers") or {}
    assert headers["X-QwenPaw-Turn"] == "a" * 32
    assert headers["X-QwenPaw-Root-Turn"] == "a" * 32
    assert headers["X-QwenPaw-Conversation"] == headers["X-QwenPaw-Root-Conversation"]
    assert enterprise_hub.turn_scopes["a" * 32]["calls"] == [
        {"provider_id": enterprise_hub.PROVIDER_ID},
    ]

    await end.run(ctx)
    assert enterprise_hub.current_scope.get() is None
    assert enterprise_hub.turn_scopes["a" * 32]["running_turns"] == 0


async def test_turn_accounting_recorded_only_when_enterprise_provider_called(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from qwenpaw.token_usage import turn_usage
    from qwenpaw.token_usage.model_wrapper import TokenRecordingModelWrapper

    enterprise_hub.turn_scopes.clear()
    enterprise_hub.session_turn_accounting.clear()
    monkeypatch.setattr(
        enterprise_hub,
        "catalog_identity",
        {"hub_id": "hub-1", "user_id": "user-1"},
    )
    conn = enterprise_hub.HubConnection(
        "https://hub.example.com",
        "member",
        "session-secret",
    )
    monkeypatch.setattr(enterprise_hub, "load_connection", lambda: conn)
    monkeypatch.setattr(
        "qwenpaw.app.routers.enterprise_hub.load_connection",
        lambda: conn,
    )

    class FakeRequest:
        request_context = {"usage_submission_id": "b" * 32}

    ctx = HookContext(
        agent_id="default",
        session_id="sess-acc",
        root_session_id="sess-acc",
        root_agent_id="default",
        workspace_dir=Path("/tmp"),
        workspace=None,
        app_services=None,
        request=FakeRequest(),
    )

    begin = enterprise_hub.EnterpriseBeginTurnHook()
    end = enterprise_hub.EnterpriseEndTurnHook()
    provider = EnterpriseHubProvider(
        id=enterprise_hub.PROVIDER_ID,
        name="Newdee Enterprise Hub",
        base_url="https://hub.example.com/api/hub/model-runtime/v1",
        api_key="model-secret",
    )

    # 1) When EnterpriseHubProvider is called, accounting is persisted to turn usage.
    await begin.run(ctx)
    provider.prepare_request("m1", "openai", {})
    await end.run(ctx)

    TokenRecordingModelWrapper._usage_by_session["sess-acc"] = {
        "provider_id": enterprise_hub.PROVIDER_ID,
        "model_name": "m1",
        "prompt_tokens": 10,
        "completion_tokens": 5,
        "total_tokens": 15,
    }
    resolved_turn, _, _ = await turn_usage.resolve_turn_usage(
        session_id="sess-acc",
        agent_id="default",
        session=None,
        user_id="",
        channel="console",
    )
    assert resolved_turn is not None
    assert resolved_turn["accounting"]["turn_id"] == "b" * 32
    assert resolved_turn["accounting"]["hub_bindings"] == [
        {"hub_id": "hub-1", "user_id": "user-1"},
    ]

    # 2) When a non-enterprise model runs, no accounting is stored and /turn-scope clears bindings.
    class FakeNonEnterpriseRequest:
        request_context = {"usage_submission_id": "c" * 32}

    ctx2 = HookContext(
        agent_id="default",
        session_id="sess-acc",
        root_session_id="sess-acc",
        root_agent_id="default",
        workspace_dir=Path("/tmp"),
        workspace=None,
        app_services=None,
        request=FakeNonEnterpriseRequest(),
    )
    await begin.run(ctx2)
    await end.run(ctx2)
    assert enterprise_hub.pop_turn_accounting_for_session("sess-acc") is None

    app = FastAPI()
    app.include_router(enterprise_hub_router, prefix="/api")
    client = TestClient(app)
    resp = client.get(
        "/api/newdee-enterprise-hub/turn-scope",
        params={"submission_id": "c" * 32},
    )
    assert resp.status_code == 200
    assert resp.json()["hub_bindings"] == []


def test_legacy_enterprise_hub_plugin_is_suppressed_from_loader_and_disk(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    legacy_dir = tmp_path / "newdee-enterprise-hub"
    legacy_dir.mkdir(parents=True)
    (legacy_dir / "plugin.json").write_text(
        json.dumps(
            {
                "id": "newdee-enterprise-hub",
                "name": "Newdee Enterprise Hub",
                "version": "1.3.4",
                "description": "Legacy",
                "author": "Newdee",
                "entry": {"python": "plugin:plugin"},
            },
        ),
        encoding="utf-8",
    )
    other_dir = tmp_path / "other-plugin"
    other_dir.mkdir(parents=True)
    (other_dir / "plugin.json").write_text(
        json.dumps(
            {
                "id": "other-plugin",
                "name": "Other",
                "version": "1.0.0",
                "description": "Other",
                "author": "Test",
                "entry": {"python": "plugin:plugin"},
            },
        ),
        encoding="utf-8",
    )

    loader = PluginLoader([tmp_path])
    discovered_ids = [manifest.id for manifest, _ in loader.discover_plugins()]
    assert discovered_ids == ["other-plugin"]

    monkeypatch.setattr("qwenpaw.config.utils.get_plugins_dir", lambda: tmp_path)
    monkeypatch.setattr(plugins_router, "_plugin_config_row", lambda _pid: {})
    monkeypatch.setattr(plugins_router, "read_plugin_origin", lambda *_a: None)
    listed_ids = [item["id"] for item in plugins_router._list_plugins_from_disk()]
    assert listed_ids == ["other-plugin"]


def test_migrates_legacy_plugin_provider_snapshot_to_builtin(
    isolated_secret_dir: Path,
) -> None:
    plugin_file = isolated_secret_dir / "providers" / "plugin" / "newdee-enterprise-hub.json"
    plugin_file.parent.mkdir(parents=True, exist_ok=True)
    plugin_file.write_text(
        json.dumps(
            {
                "id": "newdee-enterprise-hub",
                "name": "Newdee Enterprise Hub",
                "enabled": True,
                "base_url": "https://hub.example.com/api/hub/model-runtime/v1",
                "api_key": "plain-test-key",
                "extra_models": [
                    {"id": "m1", "name": "M1", "source": "user"},
                ],
            },
        ),
        encoding="utf-8",
    )

    manager = ProviderManager()
    provider = manager.get_provider("newdee-enterprise-hub")
    assert provider is not None
    assert provider.enabled is True
    assert provider.base_url == "https://hub.example.com/api/hub/model-runtime/v1"
    assert provider.api_key == "plain-test-key"
    assert [m.id for m in provider.extra_models] == ["m1"]
    assert not plugin_file.exists()
    assert (
        isolated_secret_dir / "providers" / "builtin" / "newdee-enterprise-hub.json"
    ).exists()


def test_router_status_and_turn_scope_endpoints(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app = FastAPI()
    app.include_router(enterprise_hub_router, prefix="/api")
    client = TestClient(app)

    monkeypatch.setattr(enterprise_hub, "load_connection", lambda: None)
    monkeypatch.setattr(
        enterprise_hub,
        "load_last_account",
        lambda: enterprise_hub.LastAccount("https://hub.example.com", "alice"),
    )
    monkeypatch.setattr(
        enterprise_hub,
        "load_saved_preferences",
        lambda: enterprise_hub.SavedHubPreferences(
            remember_account=True,
            remember_password=False,
            last_base_url="https://hub.example.com",
            profiles=(
                enterprise_hub.SavedHubProfile(
                    base_url="https://hub.example.com",
                    username="alice",
                    password="",
                ),
            ),
        ),
    )
    monkeypatch.setattr(enterprise_hub, "load_personal_mode", lambda: False)
    monkeypatch.setattr(enterprise_hub, "load_personal_license", lambda: None)
    resp = client.get("/api/newdee-enterprise-hub/status")
    assert resp.status_code == 200
    assert resp.json() == {
        "connected": False,
        "personalMode": False,
        "personalLicense": None,
        "baseUrl": None,
        "username": None,
        "lastBaseUrl": "https://hub.example.com",
        "lastUsername": "alice",
        "usage": None,
        "rememberAccount": True,
        "rememberPassword": False,
        "savedProfiles": [
            {
                "baseUrl": "https://hub.example.com",
                "username": "alice",
                "password": "",
            },
        ],
    }

    bad_scope = client.get(
        "/api/newdee-enterprise-hub/turn-scope",
        params={"submission_id": "invalid"},
    )
    assert bad_scope.status_code == 422


def test_saved_profiles_remember_url_account_and_encrypted_password(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    profiles_path = tmp_path / "saved_profiles.json"
    last_path = tmp_path / "last_account.json"
    monkeypatch.setattr(enterprise_hub, "encrypt", lambda value: f"ENC:{value}")
    monkeypatch.setattr(
        enterprise_hub,
        "decrypt",
        lambda value: value.removeprefix("ENC:"),
    )

    prefs = enterprise_hub.save_saved_preferences(
        "https://hub-a.example.com/",
        "alice",
        "secret-a",
        remember_account=True,
        remember_password=True,
        path=profiles_path,
        last_account_path=last_path,
    )
    assert prefs.remember_account is True
    assert prefs.remember_password is True
    assert len(prefs.profiles) == 1
    assert prefs.profiles[0].base_url == "https://hub-a.example.com"
    assert prefs.profiles[0].username == "alice"
    assert prefs.profiles[0].password == "secret-a"
    raw = json.loads(profiles_path.read_text(encoding="utf-8"))
    assert raw["profiles"][0]["encrypted_password"] == "ENC:secret-a"

    prefs2 = enterprise_hub.save_saved_preferences(
        "https://hub-b.example.com",
        "bob",
        "secret-b",
        remember_account=True,
        remember_password=False,
        path=profiles_path,
        last_account_path=last_path,
    )
    assert [p.base_url for p in prefs2.profiles] == [
        "https://hub-b.example.com",
        "https://hub-a.example.com",
    ]
    assert prefs2.profiles[0].username == "bob"
    assert prefs2.profiles[0].password == ""

    prefs3 = enterprise_hub.save_saved_preferences(
        "https://hub-c.example.com",
        "carol",
        "secret-c",
        remember_account=False,
        remember_password=True,
        path=profiles_path,
        last_account_path=last_path,
    )
    assert prefs3.remember_account is False
    assert prefs3.remember_password is False
    assert prefs3.profiles[0].base_url == "https://hub-c.example.com"
    assert prefs3.profiles[0].username == ""
    assert prefs3.profiles[0].password == ""
    assert not last_path.exists()


@pytest.mark.asyncio
async def test_get_status_clears_connection_on_unauthorized(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"detail": "unauthorized"})

    disconnected = False

    async def fake_refresh_catalog() -> None:
        return None

    async def fake_disconnect_hub() -> dict[str, Any]:
        nonlocal disconnected
        disconnected = True
        return {"ok": True}

    monkeypatch.setattr(
        enterprise_hub,
        "load_connection",
        lambda: enterprise_hub.HubConnection(
            "https://hub.example.com",
            "alice",
            "expired-token",
        ),
    )
    monkeypatch.setattr(
        enterprise_hub,
        "load_last_account",
        lambda: enterprise_hub.LastAccount("https://hub.example.com", "alice"),
    )
    monkeypatch.setattr(
        enterprise_hub,
        "load_saved_preferences",
        lambda: enterprise_hub.SavedHubPreferences(),
    )
    monkeypatch.setattr(enterprise_hub, "refresh_catalog", fake_refresh_catalog)
    monkeypatch.setattr(enterprise_hub, "disconnect_hub", fake_disconnect_hub)
    monkeypatch.setattr(
        enterprise_hub,
        "client",
        enterprise_hub.EnterpriseHubClient(
            transport=httpx.MockTransport(handler),
        ),
    )

    status = await enterprise_hub.get_status()
    assert disconnected is True
    assert status["connected"] is False
    assert status["personalMode"] is False
    assert status["baseUrl"] is None
    assert status["username"] is None


def test_personal_mode_endpoints_and_mode_switching(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import base64
    import time
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import (
        Ed25519PrivateKey,
    )
    from qwenpaw.services import personal_license

    sk = Ed25519PrivateKey.generate()
    pub_b64 = base64.b64encode(
        sk.public_key().public_bytes(
            serialization.Encoding.Raw,
            serialization.PublicFormat.Raw,
        ),
    ).decode("ascii")
    monkeypatch.setenv("NEWDEE_PERSONAL_PUBLIC_KEY", pub_b64)
    monkeypatch.setattr(
        personal_license,
        "get_device_id",
        lambda *_a, **_kw: "dev-abc-1234567890abcdef12345678",
    )

    def sign_invite(payload: dict) -> str:
        raw = json.dumps(
            payload,
            ensure_ascii=False,
            separators=(",", ":"),
            sort_keys=True,
        ).encode("utf-8")
        p_b64 = base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")
        sig = sk.sign(f"ND1.{p_b64}".encode("ascii"))
        s_b64 = base64.urlsafe_b64encode(sig).rstrip(b"=").decode("ascii")
        return f"ND1.{p_b64}.{s_b64}"

    personal_path = tmp_path / "personal_mode.json"
    license_path = tmp_path / "personal_license.json"
    conn_path = tmp_path / "connection.json"
    last_path = tmp_path / "last_account.json"
    profiles_path = tmp_path / "saved_profiles.json"

    monkeypatch.setattr(enterprise_hub, "PERSONAL_STATE_PATH", personal_path)
    monkeypatch.setattr(enterprise_hub, "PERSONAL_LICENSE_PATH", license_path)
    monkeypatch.setattr(enterprise_hub, "STATE_PATH", conn_path)
    monkeypatch.setattr(enterprise_hub, "LAST_ACCOUNT_PATH", last_path)
    monkeypatch.setattr(enterprise_hub, "SAVED_PROFILES_PATH", profiles_path)
    monkeypatch.setattr(enterprise_hub, "encrypt", lambda value: f"ENC:{value}")
    monkeypatch.setattr(
        enterprise_hub,
        "decrypt",
        lambda value: value.removeprefix("ENC:"),
    )

    class FakeProvider:
        enabled = False

    class FakeManager:
        @staticmethod
        def get_instance():
            return FakeManager()

        def get_provider(self, _pid: str):
            return FakeProvider()

        async def update_provider_async(self, _pid: str, _patch: dict):
            return True

    monkeypatch.setattr(enterprise_hub, "ProviderManager", FakeManager)

    app = FastAPI()
    app.include_router(enterprise_hub_router, prefix="/api")
    client = TestClient(app)

    req_resp = client.post(
        "/api/newdee-enterprise-hub/personal-request",
        json={
            "company": "新蝶数科",
            "username": "张三",
            "phone": "13800138000",
        },
    )
    assert req_resp.status_code == 200
    req_data = req_resp.json()
    assert req_data["requestCode"].startswith("NDREQ1.")
    decoded_req = personal_license.decode_personal_request(
        req_data["requestCode"],
    )
    assert decoded_req["d"] == "dev-abc-1234567890abcdef12345678"
    assert decoded_req["c"] == "新蝶数科"

    file_resp = client.get(
        "/api/newdee-enterprise-hub/personal-request-file",
        params={
            "company": "新蝶数科",
            "username": "张三",
            "phone": "13800138000",
        },
    )
    assert file_resp.status_code == 200
    assert "NDREQ1." in file_resp.text

    # Pasting request code into invite input is rejected clearly
    req_as_invite = client.post(
        "/api/newdee-enterprise-hub/personal-connect",
        json={"invite_code": req_data["requestCode"]},
    )
    assert req_as_invite.status_code == 400
    assert req_as_invite.json()["detail"] == "invalid_invite_code_is_request"

    # Mismatched device code is rejected
    other_device_code = sign_invite(
        {
            "v": 1,
            "d": "other-device-id",
            "c": "新蝶数科",
            "u": "张三",
            "p": "13800138000",
            "iat": int(time.time()),
            "exp": None,
        },
    )
    mismatch = client.post(
        "/api/newdee-enterprise-hub/personal-connect",
        json={"invite_code": other_device_code},
    )
    assert mismatch.status_code == 400
    assert mismatch.json()["detail"] == "invite_code_device_mismatch"

    # Expired invite code is rejected
    expired_code = sign_invite(
        {
            "v": 1,
            "d": "dev-abc-1234567890abcdef12345678",
            "c": "新蝶数科",
            "u": "张三",
            "p": "13800138000",
            "iat": int(time.time()) - 200,
            "exp": int(time.time()) - 10,
        },
    )
    expired = client.post(
        "/api/newdee-enterprise-hub/personal-connect",
        json={"invite_code": expired_code},
    )
    assert expired.status_code == 400
    assert expired.json()["detail"] == "invite_code_expired"

    # Seed an enterprise connection to ensure personal-connect switches identity cleanly.
    enterprise_hub.save_connection(
        enterprise_hub.HubConnection(
            "https://hub.example.com",
            "alice",
            "secret",
        ),
        conn_path,
    )

    valid_code = sign_invite(
        {
            "v": 1,
            "d": "dev-abc-1234567890abcdef12345678",
            "c": "新蝶数科",
            "u": "张三",
            "p": "13800138000",
            "iat": int(time.time()),
            "exp": int(time.time()) + 3600,
        },
    )
    # Multiline formatted license file text is also accepted directly
    formatted_license = (
        "# 新小蝶个人授权文件\n"
        "用户名: 张三\n"
        f"{valid_code}\n"
    )
    # Activate-only saves license without entering personal mode session yet
    act_only = client.post(
        "/api/newdee-enterprise-hub/personal-activate",
        json={"invite_code": formatted_license},
    )
    assert act_only.status_code == 200
    assert act_only.json()["personalMode"] is False
    assert act_only.json()["personalLicense"]["valid"] is True
    assert act_only.json()["personalLicense"]["username"] == "张三"
    assert license_path.exists()
    assert not personal_path.exists()

    ok = client.post(
        "/api/newdee-enterprise-hub/personal-connect",
        json={"invite_code": formatted_license},
    )
    assert ok.status_code == 200
    assert ok.json()["connected"] is False
    assert ok.json()["personalMode"] is True
    assert ok.json()["personalLicense"]["valid"] is True
    assert ok.json()["personalLicense"]["username"] == "张三"
    assert personal_path.exists()
    assert license_path.exists()
    assert not conn_path.exists()

    exited = client.post("/api/newdee-enterprise-hub/personal-disconnect")
    assert exited.status_code == 200
    assert exited.json()["ok"] is True
    assert exited.json()["personalMode"] is False
    assert exited.json()["personalLicense"]["valid"] is True
    assert not personal_path.exists()
    assert license_path.exists()

    # One-click re-enter without re-typing invite code
    reentered = client.post(
        "/api/newdee-enterprise-hub/personal-connect",
        json={},
    )
    assert reentered.status_code == 200
    assert reentered.json()["personalMode"] is True
    assert personal_path.exists()

    # Built-in test invite code NEWDEE2026 works offline across reloads
    test_ok = client.post(
        "/api/newdee-enterprise-hub/personal-connect",
        json={"invite_code": " newdee2026 "},
    )
    assert test_ok.status_code == 200
    assert test_ok.json()["personalMode"] is True
    assert test_ok.json()["personalLicense"]["username"] == "新小蝶"
    assert test_ok.json()["personalLicense"]["company"] == "江苏新蝶数字科技有限公司"
    assert test_ok.json()["personalLicense"]["phone"] == "无"
    assert test_ok.json()["personalLicense"]["expiresAt"] is None
