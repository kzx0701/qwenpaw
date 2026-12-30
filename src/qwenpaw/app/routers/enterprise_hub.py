# -*- coding: utf-8 -*-
"""FastAPI router for built-in Newdee Enterprise Hub integration."""

from __future__ import annotations

import logging
from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Request, Response
import httpx
from pydantic import BaseModel

from ...services.enterprise_hub import (
    HubError,
    activate_personal,
    connect_hub,
    connect_personal,
    create_personal_request,
    disconnect_hub,
    disconnect_personal,
    get_status,
    is_valid_submission_id,
    is_valid_usage_ref,
    load_connection,
    refresh_catalog,
    turn_scopes,
)

from ..agent_context import get_active_agent_id, get_agent_for_request

logger = logging.getLogger("qwenpaw.app.routers.enterprise_hub")

router = APIRouter(
    prefix="/newdee-enterprise-hub",
    tags=["newdee-enterprise-hub"],
)


class ConnectBody(BaseModel):
    base_url: str
    username: str
    password: str
    remember_account: bool = True
    remember_password: bool = False


class PersonalRequestBody(BaseModel):
    company: str
    username: str
    phone: str


class PersonalConnectBody(BaseModel):
    invite_code: str = ""


@router.get("/status")
async def enterprise_hub_status(request: Request):
    return await get_status(request)


@router.post("/refresh-catalog")
async def enterprise_hub_refresh_catalog():
    """Pull the latest model catalog from the connected Enterprise Hub."""
    if load_connection() is None:
        raise HTTPException(status_code=409, detail="hub_not_connected")
    try:
        models, changed = await refresh_catalog()
    except HubError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"ok": True, "count": len(models), "changed": changed}


@router.get("/conversation-usage")
async def enterprise_hub_conversation_usage(
    conversation_key: str,
    turn_id: str,
    hub_id: str,
    user_id: str,
):
    for value in (conversation_key, turn_id, hub_id, user_id):
        if not is_valid_usage_ref(value):
            raise HTTPException(422, "invalid_usage_reference")
    connection = load_connection()
    if connection is None:
        raise HTTPException(409, "hub_not_connected")
    try:
        async with httpx.AsyncClient(timeout=15) as transport:
            response = await transport.get(
                f"{connection.base_url}/api/hub/me/usage/conversations",
                params={
                    "conversation_key": conversation_key,
                    "turn_id": turn_id,
                    "include_children": "true",
                },
                headers={
                    "Authorization": f"Bearer {connection.session_token}",
                },
            )
        response.raise_for_status()
        value = response.json()
        if (
            load_connection() != connection
            or value.get("hub_id") != hub_id
            or value.get("user_id") != user_id
            or value.get("conversation_key") != conversation_key
            or value.get("turn_id") != turn_id
        ):
            raise HTTPException(409, "hub_usage_account_changed")
        return value
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(502, "hub_usage_unavailable") from None


@router.get("/turn-scope")
async def enterprise_hub_turn_scope(submission_id: str):
    if not is_valid_submission_id(submission_id):
        raise HTTPException(422, "invalid_submission")
    scope = turn_scopes.get(submission_id)
    if scope is None:
        raise HTTPException(404, "turn_not_started")
    if scope["connection"] != load_connection():
        raise HTTPException(409, "hub_usage_account_changed")
    payload = {
        key: value
        for key, value in scope.items()
        if key not in {"connection", "session_id"}
    }
    if not payload.get("running_turns") and not payload.get("calls"):
        payload["hub_bindings"] = []
    return payload


@router.post("/connect")
async def enterprise_hub_connect(body: ConnectBody, request: Request):
    workspace = None
    try:
        workspace = await get_agent_for_request(request)
    except HTTPException as exc:
        if exc.status_code not in (403, 404):
            raise
        logger.warning(
            "Requested agent unavailable during Enterprise Hub connect; "
            "falling back to active agent: %s",
            exc.detail,
        )
        try:
            workspace = await get_agent_for_request(
                request,
                agent_id=get_active_agent_id(),
            )
        except Exception:
            logger.warning(
                "Enterprise MCP workspace unavailable during connect",
            )
            workspace = None
    except Exception:
        logger.warning("Enterprise MCP workspace unavailable during connect")
        workspace = None
    try:
        return await connect_hub(
            body.base_url,
            body.username,
            body.password,
            remember_account=body.remember_account,
            remember_password=body.remember_password,
            workspace=workspace,
            registry=getattr(request.app.state, "multi_agent_manager", None),
        )
    except HubError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:  # never expose tokens or upstream response bodies
        logger.exception("Enterprise Hub connection failed")
        raise HTTPException(
            status_code=500,
            detail="local_configuration_failed",
        ) from exc


@router.post("/disconnect")
async def enterprise_hub_disconnect(request: Request):
    registry = getattr(request.app.state, "multi_agent_manager", None)
    result = await disconnect_hub(registry)
    if result is None:
        raise HTTPException(
            status_code=503,
            detail="provider_unavailable",
        )
    return result


@router.post("/personal-request")
async def personal_mode_request(body: PersonalRequestBody):
    try:
        return create_personal_request(body.company, body.username, body.phone)
    except HubError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Personal request code generation failed")
        raise HTTPException(
            status_code=500,
            detail="local_configuration_failed",
        ) from exc


@router.get("/personal-request-file")
async def personal_mode_request_file(
    company: str,
    username: str,
    phone: str,
):
    try:
        artifact = create_personal_request(company, username, phone)
    except HubError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    encoded_name = quote(artifact["filename"])
    return Response(
        content=artifact["fileContent"],
        media_type="text/plain; charset=utf-8",
        headers={
            "Content-Disposition": (
                'attachment; filename="newdee-activation-request.txt"; '
                f"filename*=UTF-8''{encoded_name}"
            ),
        },
    )


@router.post("/personal-activate")
async def personal_mode_activate(body: PersonalConnectBody):
    try:
        return activate_personal(body.invite_code)
    except HubError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Personal license activation failed")
        raise HTTPException(
            status_code=500,
            detail="local_configuration_failed",
        ) from exc


@router.post("/personal-connect")
async def personal_mode_connect(body: PersonalConnectBody, request: Request):
    try:
        return await connect_personal(
            body.invite_code, getattr(request.app.state, "multi_agent_manager", None),
        )
    except HubError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Personal mode activation failed")
        raise HTTPException(
            status_code=500,
            detail="local_configuration_failed",
        ) from exc


@router.post("/personal-disconnect")
async def personal_mode_disconnect():
    return await disconnect_personal()
