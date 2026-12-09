# -*- coding: utf-8 -*-
"""FastAPI router for built-in Newdee Plugin Marketplace."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from ...services.newdee_marketplace import (
    MarketplaceError,
    catalog_url,
    cleanup_staged,
    fetch_catalog,
    get_staged_zip_path,
    prepare_install,
)

router = APIRouter(
    prefix="/newdee-marketplace",
    tags=["newdee-marketplace"],
)


class PrepareRequest(BaseModel):
    plugin_id: str = Field(..., min_length=1, max_length=128)


class CleanupRequest(BaseModel):
    token: str = Field(..., min_length=1, max_length=128)


def _to_http(exc: MarketplaceError) -> HTTPException:
    return HTTPException(
        status_code=exc.status,
        detail={"code": exc.code, "message": str(exc)},
    )


@router.get("/health", summary="Marketplace plugin health")
def marketplace_health() -> dict:
    return {"ok": True, "catalog_url": catalog_url()}


@router.get("/catalog", summary="Fetch read-only remote plugin catalog")
async def get_catalog(
    refresh: bool = Query(default=True, description="Bypass in-memory cache"),
) -> dict:
    try:
        return await run_in_threadpool(fetch_catalog, force_refresh=refresh)
    except MarketplaceError as exc:
        raise _to_http(exc) from exc


@router.post("/prepare", summary="Download and verify a plugin zip for installation")
async def prepare_plugin_install(payload: PrepareRequest) -> dict:
    try:
        return await run_in_threadpool(prepare_install, payload.plugin_id.strip())
    except MarketplaceError as exc:
        raise _to_http(exc) from exc


@router.get("/staged/{token}", summary="Download staged zip blob for fallback upload")
def download_staged_zip(token: str) -> FileResponse:
    try:
        zip_path = get_staged_zip_path(token)
    except MarketplaceError as exc:
        raise _to_http(exc) from exc
    return FileResponse(
        path=zip_path,
        media_type="application/zip",
        filename=zip_path.name,
    )


@router.post("/cleanup", summary="Delete staged temporary plugin package")
def cleanup_plugin_staging(payload: CleanupRequest) -> dict:
    removed = cleanup_staged(payload.token.strip())
    return {"ok": True, "removed": removed}
