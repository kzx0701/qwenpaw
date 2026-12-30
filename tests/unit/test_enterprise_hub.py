# -*- coding: utf-8 -*-
"""Unit tests for built-in Newdee Enterprise Hub service, provider, and migration."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import httpx
import pytest

from qwenpaw.app.routers import plugins as plugins_router
from qwenpaw.app.routers.enterprise_hub import router as enterprise_hub_router
from qwenpaw.plugins.loader import PluginLoader
from qwenpaw.providers.enterprise_hub_provider import EnterpriseHubProvider
from qwenpaw.providers.provider_catalog import BUILTIN_PROVIDERS
from qwenpaw.providers.provider_manager import ProviderManager
from qwenpaw.providers.thinking import ThinkingControl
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
                    "thinking_control": {
                        "kind": "effort",
                        "efforts": ["low", "medium", "high"],
                        "supports_off": False,
                    },
                },
                {"id": "enterprise-chat", "name": "duplicate"},
                {
                    "id": "invalid-thinking",
                    "name": "Invalid Thinking",
                    "thinking_control": {"kind": "budget"},
                },
            ],
        },
    )
    assert len(models) == 2
    assert models[0]["id"] == "enterprise-chat"
    assert models[0]["supports_multimodal"] is True
    assert models[0]["max_input_length"] == 32768
    assert models[0]["max_output_length"] == 4096
    assert models[0]["effective_credit_multiplier"] == "1.5"
    assert models[0]["thinking_control"]["efforts"] == [
        "low",
        "medium",
        "high",
    ]
    assert "thinking_control" not in models[1]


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


def test_enterprise_hub_provider_keeps_upstream_thinking_control() -> None:
    from qwenpaw.providers.model_info import ModelInfo

    provider = EnterpriseHubProvider(
        id=enterprise_hub.PROVIDER_ID,
        name="Newdee Enterprise Hub",
        extra_models=[
            ModelInfo(
                id="m1",
                name="M1",
                thinking_control=ThinkingControl(
                    kind="budget",
                    budget_min=1024,
                    budget_max=8192,
                    wire="anthropic_budget",
                ),
            ),
        ],
    )
    control = provider.thinking_control("m1")
    assert control.kind == "budget"
    assert control.wire == "anthropic_budget"
    assert provider.supports_agent_thinking("m1") is True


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


class FakeWorkspace:
    def __init__(self, tmp_path: Path) -> None:
        self.workspace_dir = tmp_path


@pytest.mark.asyncio
async def test_enterprise_mcp_fetch_uses_session_token(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        assert request.url.path == "/api/hub/my/enterprise-mcp"
        assert request.headers["Authorization"] == "Bearer session-secret"
        return httpx.Response(
            200,
            json={
                "items": [
                    {
                        "service_id": "svc-1",
                        "name": "Order MCP",
                        "proxy_url": "/api/hub/enterprise-mcp/svc-1",
                        "allowed_tools": ["query_order"],
                        "revision": 2,
                    },
                ],
            },
        )

    monkeypatch.setattr(
        enterprise_hub,
        "client",
        enterprise_hub.HubClient(transport=httpx.MockTransport(handler)),
    )
    items = await enterprise_hub.client.enterprise_mcp(
        enterprise_hub.HubConnection(
            "https://hub.example.com",
            "member",
            "session-secret",
        ),
    )
    assert len(requests) == 1
    assert items[0]["service_id"] == "svc-1"


@pytest.mark.asyncio
async def test_sync_enterprise_mcp_creates_and_prunes_managed_cards(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    service = {
        "service_id": "svc-1",
        "name": "Order MCP",
        "proxy_url": "/api/hub/enterprise-mcp/svc-1",
        "allowed_tools": ["query_order"],
        "revision": 2,
    }

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "items": [service],
            },
        )

    monkeypatch.setattr(
        enterprise_hub,
        "client",
        enterprise_hub.HubClient(transport=httpx.MockTransport(handler)),
    )
    connection = enterprise_hub.HubConnection(
        "https://hub.example.com",
        "member",
        "session-secret",
    )
    monkeypatch.setattr(
        enterprise_hub,
        "load_connection",
        lambda: connection,
    )
    workspace = FakeWorkspace(tmp_path)
    count = await enterprise_hub.sync_enterprise_mcp(workspace, connection)
    assert count == 1

    from qwenpaw.app.driver_config_service import DriverConfigService

    driver_config = DriverConfigService(workspace)
    card = await driver_config.load_card(
        "enterprise-hub-svc-1",
        protocol="mcp",
    )
    assert card.endpoint["transport"] == "streamable_http"
    assert card.endpoint["url"] == (
        "https://hub.example.com/api/hub/enterprise-mcp/svc-1"
    )
    assert card.config["managed_by"] == "newdee-enterprise-hub"
    assert card.config["tools"] == ["query_order"]
    assert card.config["service_revision"] == 2
    assert card.config["description"] == ""
    credential = await driver_config.load_optional_credential(
        "mcp/enterprise-hub-svc-1",
    )
    assert credential is not None
    assert credential.secrets

    service = {
        **service,
        "allowed_tools": None,
    }
    await enterprise_hub.sync_enterprise_mcp(workspace)
    card = await driver_config.load_card(
        "enterprise-hub-svc-1",
        protocol="mcp",
    )
    assert card.config["tools"] is None

    handler = lambda _request: httpx.Response(200, json={"items": []})
    monkeypatch.setattr(
        enterprise_hub,
        "client",
        enterprise_hub.HubClient(transport=httpx.MockTransport(handler)),
    )
    await enterprise_hub.sync_enterprise_mcp(workspace)
    cards = await driver_config.list_cards(protocol="mcp")
    assert cards == []


async def test_enterprise_mcp_switches_are_independent_of_refresh(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from qwenpaw.app.routers import mcp
    from qwenpaw.config import utils

    agents = {
        name: FakeWorkspace(tmp_path / name) for name in ("default", "finance")
    }
    monkeypatch.setattr(utils, "get_agent_dirs", lambda: [])
    connection = enterprise_hub.HubConnection(
        "https://hub.example.com",
        "member",
        "desktop-session",
    )
    monkeypatch.setattr(enterprise_hub, "load_connection", lambda: connection)
    items = [
        {
            "service_id": service,
            "name": service.title(),
            "proxy_url": f"/api/hub/enterprise-mcp/{service}",
            "allowed_tools": ["lookup"],
            "revision": 1,
        }
        for service in ("brain", "erp")
    ]
    requested = asyncio.Event()
    release = asyncio.Event()
    pause = False
    fail = False

    async def catalog(_request):
        if pause:
            requested.set()
            await release.wait()
        if fail:
            return httpx.Response(502)
        return httpx.Response(200, json={"items": items})

    monkeypatch.setattr(
        enterprise_hub,
        "client",
        enterprise_hub.HubClient(transport=httpx.MockTransport(catalog)),
    )

    async def agent_for_request(request):
        return agents[request.headers["X-Agent-Id"]]

    monkeypatch.setattr(mcp, "_agent_for_request", agent_for_request)
    app = FastAPI()
    app.state.multi_agent_manager = SimpleNamespace(agents=agents)
    app.include_router(mcp.router)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://desktop",
    ) as http:
        default = {"X-Agent-Id": "default"}
        finance = {"X-Agent-Id": "finance"}

        async def sync(headers):
            return (
                await http.post("/mcp/enterprise/sync", headers=headers)
            ).json()

        async def toggle(service, headers, enabled):
            response = await http.patch(
                f"/mcp/toggle/enterprise-hub-{service}",
                headers=headers,
                json={"enabled": enabled},
            )
            assert response.status_code == 200
            assert response.json()["enabled"] is enabled

        for agent in (default, finance):
            initial = (await sync(agent))["clients"]
            assert len(initial) == 2
            assert not any(card["enabled"] for card in initial)

        policy_url = "/mcp/policy/enterprise-hub-brain"
        baseline = (await http.get(policy_url, headers=finance)).json()
        for effect in ("allow", "deny", "ask"):
            policy = {
                **baseline,
                "default_effect": effect,
                "tool_defaults": [{"tool_name": "lookup", "effect": "deny"}],
            }
            response = await http.put(policy_url, headers=default, json=policy)
            assert response.status_code == 200
            assert response.json()["default_effect"] == effect

        await toggle("brain", default, True)
        await toggle("erp", finance, True)
        await toggle("erp", default, True)
        pause = True
        refresh = asyncio.create_task(sync(default))
        await asyncio.wait_for(requested.wait(), timeout=3)
        switch = asyncio.create_task(toggle("erp", default, False))
        release.set()
        await asyncio.gather(refresh, switch)
        pause = False
        items[1].update(
            name="数字大脑 MCP", description="查看授权数据集", revision=2,
        )

        def enabled(payload):
            assert all(
                card["source"] == "enterprise_hub" and not card["headers"]
                for card in payload["clients"]
            )
            return {
                card["name"]: card["enabled"] for card in payload["clients"]
            }

        refreshed = await sync(default)
        assert (await http.get(policy_url, headers=default)).json() == policy
        assert (await http.get(policy_url, headers=finance)).json() == baseline
        updated = next(
            c for c in refreshed["clients"] if c["key"] == "enterprise-hub-erp"
        )
        assert updated["description"] == "查看授权数据集"
        assert enabled(refreshed) == {
            "Brain": True,
            "数字大脑 MCP": False,
        }
        assert enabled(await sync(finance)) == {
            "Brain": False,
            "数字大脑 MCP": True,
        }
        fail = True
        unavailable = await sync(default)
        assert unavailable["status"] == "unavailable"
        assert enabled(unavailable) == {"Brain": True, "数字大脑 MCP": False}
        fail = False
        items.clear()
        assert await sync(default) == {"status": "ready", "clients": []}
        assert (await http.get("/mcp", headers=finance)).json() == []


async def test_startup_and_disconnect_use_real_workspaces(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from qwenpaw.app.driver_config_service import DriverConfigService
    from qwenpaw.app.mcp.config_service import MCPConfigService
    from qwenpaw.app.mcp.schemas import (
        MCPClientCreateRequest,
        MCPClientUpdateRequest,
    )
    from qwenpaw.config import utils
    from qwenpaw.drivers.adapters.mcp_card_builder import mcp_credential_ref

    default = FakeWorkspace(tmp_path / "default")
    stopped = FakeWorkspace(tmp_path / "stopped")
    registry = SimpleNamespace(agents={"default": default})
    monkeypatch.setattr(
        utils, "get_agent_dirs", lambda: [stopped.workspace_dir]
    )
    connection = enterprise_hub.HubConnection(
        "https://hub.example.com/team",
        "member",
        "session-secret",
    )
    items = [
        {
            "service_id": "orders",
            "name": "Orders",
            "proxy_url": "/api/hub/enterprise-mcp/orders",
            "allowed_tools": ["query_order"],
            "revision": 1,
        }
    ]

    def catalog(_request):
        return httpx.Response(200, json={"items": items})

    async def refresh():
        pass

    async def update_provider(*_args):
        return True

    def disconnect():
        nonlocal connection
        connection = None

    monkeypatch.setattr(enterprise_hub, "load_connection", lambda: connection)
    monkeypatch.setattr(enterprise_hub, "refresh_catalog", refresh)
    monkeypatch.setattr(enterprise_hub, "delete_connection", disconnect)
    monkeypatch.setattr(
        enterprise_hub, "saved_preferences_payload", lambda: {}
    )
    monkeypatch.setattr(
        ProviderManager,
        "get_instance",
        lambda: SimpleNamespace(
            update_provider_async=update_provider,
        ),
    )
    monkeypatch.setattr(
        enterprise_hub,
        "client",
        enterprise_hub.HubClient(
            transport=httpx.MockTransport(catalog),
        ),
    )

    await MCPConfigService(default).create_client(
        "enterprise-hub-personal",
        MCPClientCreateRequest(name="Personal"),
    )
    await enterprise_hub.sync_catalog_on_startup(registry)
    await enterprise_hub.sync_enterprise_mcp(stopped)
    service_key = "enterprise-hub-orders"
    config = DriverConfigService(default)
    managed = await config.load_card(service_key, protocol="mcp")
    assert managed.endpoint["url"] == (
        "https://hub.example.com/team/api/hub/enterprise-mcp/orders"
    )

    mcp_config = MCPConfigService(default)
    assert (await mcp_config.build_info_from_card(managed)).headers == {}
    with pytest.raises(HTTPException) as blocked:
        await mcp_config.update_client(
            service_key,
            MCPClientUpdateRequest(url="https://other.example/mcp"),
        )
    assert blocked.value.status_code == 409

    # An invalid directory reply must not replace good local configuration.
    items[0]["proxy_url"] = "/wrong-proxy"
    with pytest.raises(enterprise_hub.HubError):
        await enterprise_hub.sync_enterprise_mcp(default)
    assert await config.load_card(service_key, protocol="mcp") == managed

    app = FastAPI()
    app.state.multi_agent_manager = registry
    app.include_router(enterprise_hub_router)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://desktop",
    ) as http:
        response = await http.post("/newdee-enterprise-hub/disconnect")
    assert response.json()["ok"] is True
    assert [card.name for card in await config.list_cards(protocol="mcp")] == [
        "enterprise-hub-personal",
    ]
    assert await DriverConfigService(stopped).list_cards(protocol="mcp") == []
    assert (
        await config.load_optional_credential(mcp_credential_ref(service_key))
        is None
    )


async def test_switch_account_clears_previous_grants_even_if_sync_fails(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from qwenpaw.app.driver_config_service import DriverConfigService
    from qwenpaw.config import utils

    first = enterprise_hub.HubConnection(
        "https://hub.example", "first", "first-token"
    )
    second = enterprise_hub.HubConnection(
        "https://hub.example", "second", "second-token"
    )
    connection = first
    workspace = FakeWorkspace(tmp_path)
    registry = SimpleNamespace(agents={"default": workspace})

    def directory(req):
        if req.headers["Authorization"] == "Bearer second-token":
            return httpx.Response(503)
        return httpx.Response(
            200,
            json={
                "items": [
                    {
                        "service_id": "orders",
                        "name": "Orders",
                        "allowed_tools": [],
                        "revision": 1,
                        "proxy_url": "/api/hub/enterprise-mcp/orders",
                    }
                ]
            },
        )

    async def connect(*_args):
        return enterprise_hub.HubConnectResult(
            second,
            second.base_url,
            "model-token",
            {"models": [{"id": "test-model"}]},
            None,
        )

    async def update_provider(*_args):
        return True

    def save_connection(value):
        nonlocal connection
        connection = value

    client = enterprise_hub.HubClient(transport=httpx.MockTransport(directory))
    monkeypatch.setattr(client, "connect", connect)
    monkeypatch.setattr(enterprise_hub, "client", client)
    monkeypatch.setattr(enterprise_hub, "load_connection", lambda: connection)
    monkeypatch.setattr(enterprise_hub, "save_connection", save_connection)
    monkeypatch.setattr(
        enterprise_hub, "save_saved_preferences", lambda *a, **k: None
    )
    monkeypatch.setattr(
        enterprise_hub, "saved_preferences_payload", lambda *_: {}
    )
    monkeypatch.setattr(utils, "get_agent_dirs", lambda: [])
    monkeypatch.setattr(
        ProviderManager,
        "get_instance",
        lambda: SimpleNamespace(
            update_provider_async=update_provider,
        ),
    )

    assert await enterprise_hub.sync_enterprise_mcp(workspace) == 1
    status = await enterprise_hub.connect_hub(
        second.base_url,
        second.username,
        "password",
        workspace=workspace,
        registry=registry,
    )

    assert status["username"] == "second"
    assert (
        await DriverConfigService(workspace).list_cards(protocol="mcp") == []
    )
    # A delayed status refresh for the first account cannot recreate cards.
    assert await enterprise_hub.sync_enterprise_mcp(workspace, first) == 0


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

    async def fake_disconnect_hub(registry, *, expired: bool):
        nonlocal disconnected
        assert expired
        disconnected = True
        return {"ok": True}

    monkeypatch.setattr(
        enterprise_hub,
        "load_connection",
        lambda: (
            None
            if disconnected
            else enterprise_hub.HubConnection(
                "https://hub.example.com",
                "alice",
                "expired-token",
            )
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
        lambda: enterprise_hub.SavedHubPreferences(
            remember_account=False,
            remember_password=False,
            last_base_url=None,
            profiles=(),
        ),
    )
    monkeypatch.setattr(
        enterprise_hub, "refresh_catalog", fake_refresh_catalog
    )
    monkeypatch.setattr(enterprise_hub, "_disconnect_hub", fake_disconnect_hub)
    monkeypatch.setattr(
        enterprise_hub,
        "client",
        enterprise_hub.HubClient(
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


def test_enterprise_hub_connect_falls_back_when_agent_header_missing(
    monkeypatch,
):
    from fastapi import FastAPI, HTTPException
    from fastapi.testclient import TestClient

    from qwenpaw.app.routers import enterprise_hub as router_module

    calls = []
    fallback_workspace = object()

    async def fake_get_agent_for_request(_request, agent_id=None):
        calls.append(agent_id)
        if agent_id is None:
            raise HTTPException(status_code=404, detail="Agent 'PNMGEh' not found")
        return fallback_workspace

    received = {}

    async def fake_connect_hub(
        base_url,
        username,
        password,
        *,
        remember_account=True,
        remember_password=False,
        workspace=None,
        registry=None,
    ):
        received["workspace"] = workspace
        return {"baseUrl": base_url, "username": username, "usage": None}

    monkeypatch.setattr(
        router_module,
        "get_agent_for_request",
        fake_get_agent_for_request,
    )
    monkeypatch.setattr(
        router_module,
        "get_active_agent_id",
        lambda: "default",
    )
    monkeypatch.setattr(router_module, "connect_hub", fake_connect_hub)

    app = FastAPI()
    app.include_router(router_module.router, prefix="/api")
    client = TestClient(app)

    res = client.post(
        "/api/newdee-enterprise-hub/connect",
        headers={"X-Agent-Id": "PNMGEh"},
        json={
            "base_url": "https://hub.example.com",
            "username": "alice",
            "password": "secret",
        },
    )
    assert res.status_code == 200
    assert res.json()["username"] == "alice"
    assert calls == [None, "default"]
    assert received["workspace"] is fallback_workspace


@pytest.mark.asyncio
async def test_refresh_catalog_syncs_remote_models_and_keeps_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from qwenpaw.providers.model_info import ModelInfo

    catalog = {
        "models": [
            {
                "id": "m1",
                "name": "M1",
                "effective_credit_multiplier": 2,
                "thinking_control": {
                    "kind": "effort",
                    "efforts": ["low", "high"],
                    "supports_off": False,
                },
            },
            {"id": "m2", "name": "M2"},
            {"id": "m3", "name": "M3"},
        ],
    }
    seen_tokens: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/hub/model-runtime/catalog"
        seen_tokens.append(request.headers["Authorization"])
        return httpx.Response(200, json=catalog)

    real_async_client = httpx.AsyncClient

    def async_client(*_args, **_kwargs):
        return real_async_client(transport=httpx.MockTransport(handler))

    provider = EnterpriseHubProvider(
        id=enterprise_hub.PROVIDER_ID,
        name="Newdee Enterprise Hub",
        api_key="model-secret",
        base_url="https://gateway.example.com/api/hub/model-runtime/v1",
        extra_models=[ModelInfo(id="m1", name="Old M1")],
    )

    async def update_provider(_provider_id: str, config: dict) -> bool:
        if "extra_models" in config:
            provider.extra_models = [
                ModelInfo.model_validate(model) for model in config["extra_models"]
            ]
        return True

    monkeypatch.setattr(enterprise_hub.httpx, "AsyncClient", async_client)
    monkeypatch.setattr(
        enterprise_hub,
        "load_connection",
        lambda: enterprise_hub.HubConnection(
            "https://hub.example.com",
            "alice",
            "session-secret",
        ),
    )
    monkeypatch.setattr(
        ProviderManager,
        "get_instance",
        lambda: SimpleNamespace(
            get_provider=lambda _id: provider,
            update_provider_async=update_provider,
        ),
    )

    models, changed = await enterprise_hub.refresh_catalog()
    assert [model["id"] for model in models] == ["m1", "m2", "m3"]
    assert seen_tokens == ["Bearer model-secret"]
    assert changed is True
    assert {m.id for m in provider.extra_models} == {"m1", "m2", "m3"}
    assert provider.extra_models[0].name == "M1 · ×2"
    assert provider.extra_models[0].thinking_control.efforts == ["low", "high"]

    models, changed = await enterprise_hub.refresh_catalog()
    assert changed is False

    # A locally disabled model must not be re-enabled by a catalog refresh.
    disabled = next(m for m in provider.extra_models if m.id == "m2")
    disabled.source = "discovered"
    disabled.thinking_control = ThinkingControl(
        kind="effort",
        efforts=["medium"],
    )
    provider.extra_models = [m for m in provider.extra_models if m.id != "m2"]
    provider.discovered_models = [disabled]
    models, changed = await enterprise_hub.refresh_catalog()
    assert changed is False
    assert provider.discovered_models[0].thinking_control.efforts == ["medium"]

    catalog["models"][0]["thinking_control"]["efforts"] = ["minimal", "max"]
    models, changed = await enterprise_hub.refresh_catalog()
    assert changed is True
    assert {m.id for m in provider.extra_models} == {"m1", "m3"}
    assert {m.id for m in provider.discovered_models} == {"m2"}
    assert provider.extra_models[0].thinking_control.efforts == [
        "minimal",
        "max",
    ]
    assert provider.discovered_models[0].thinking_control.efforts == ["medium"]


def test_refresh_catalog_endpoint(monkeypatch: pytest.MonkeyPatch) -> None:
    from qwenpaw.app.routers import enterprise_hub as router_module

    monkeypatch.setattr(
        router_module,
        "load_connection",
        lambda: enterprise_hub.HubConnection(
            "https://hub.example.com",
            "alice",
            "session-secret",
        ),
    )

    async def fake_refresh():
        return [{"id": "m1"}, {"id": "m2"}], True

    monkeypatch.setattr(router_module, "refresh_catalog", fake_refresh)
    app = FastAPI()
    app.include_router(router_module.router, prefix="/api")
    res = TestClient(app).post("/api/newdee-enterprise-hub/refresh-catalog")
    assert res.status_code == 200
    assert res.json() == {"ok": True, "count": 2, "changed": True}

    monkeypatch.setattr(router_module, "load_connection", lambda: None)
    res = TestClient(app).post("/api/newdee-enterprise-hub/refresh-catalog")
    assert res.status_code == 409
