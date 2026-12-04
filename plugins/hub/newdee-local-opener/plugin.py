# -*- coding: utf-8 -*-
"""Newdee Local Opener plugin backend.

Exposes authenticated HTTP endpoints under ``/api/newdee-local-opener`` so
the Console frontend can open or reveal workspace/attachment files directly
using the local operating system's default application or file manager.

Only active when the backend runs locally (personal/standalone mode).
In remote Hub mode (``QWENPAW_HUB_MODEL_TOKEN`` present), local GUI open
is disabled.
"""

from __future__ import annotations

import asyncio
import logging
import os
import subprocess
import sys
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal, Optional
from urllib.parse import unquote, urlparse

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

if TYPE_CHECKING:
    from qwenpaw.plugins.api import PluginApi

PLUGIN_ID = "newdee-local-opener"
API_PREFIX = "/newdee-local-opener"

logger = logging.getLogger("qwenpaw.plugins.newdee_local_opener")

_SUPPORTED_SOURCES = {
    "workspace",
    "attachment",
    "profile",
    "memory",
    "daily",
    "digest",
}


class OpenLocalFileRequest(BaseModel):
    """Request payload for opening or revealing a local file."""

    action: Literal["open", "reveal"] = Field(
        default="open",
        description="Operation: 'open' in default app or 'reveal' in folder.",
    )
    source: Literal[
        "workspace",
        "attachment",
        "profile",
        "memory",
        "daily",
        "digest",
    ] = Field(
        default="workspace",
        description="File target source from Console.",
    )
    path: str = Field(
        ...,
        min_length=1,
        description="Relative workspace path or local file path.",
    )
    root: str = Field(
        default="project",
        description="Workspace root ('project', 'workspace', or 'project:<dir>').",
    )
    artifact_url: Optional[str] = Field(
        default=None,
        description="Optional /api/files/preview/... URL for attachments.",
    )


def is_hub_mode() -> bool:
    """Return True when running inside a remote Hub runtime container."""
    return bool(os.environ.get("QWENPAW_HUB_MODEL_TOKEN"))


def _reveal_label(platform: str) -> str:
    if platform == "darwin":
        return "在访达中显示"
    if platform.startswith("win"):
        return "在资源管理器中显示"
    return "在文件夹中显示"


def _extract_preview_path(artifact_url: Optional[str]) -> Optional[str]:
    """Extract filesystem path from ``/api/files/preview/<path>`` URL."""
    if not artifact_url:
        return None
    marker = "/files/preview/"
    idx = artifact_url.find(marker)
    if idx < 0:
        return None
    encoded = artifact_url[idx + len(marker) :].split("?", 1)[0].split("#", 1)[0]
    if not encoded:
        return None
    decoded = unquote(encoded)
    if len(decoded) >= 4 and decoded[0] == "/" and decoded[2] == ":" and decoded[1].isalpha():
        return decoded[1:]
    if decoded.startswith("/") or (len(decoded) >= 3 and decoded[1] == ":" and decoded[0].isalpha()):
        return decoded
    return "/" + decoded.lstrip("/")


def _normalize_attachment_path(raw_path: str, artifact_url: Optional[str]) -> Path:
    """Parse an attachment path, ``file://`` URI, or preview URL into a Path."""
    candidate = raw_path.strip()
    if candidate.lower().startswith("file://"):
        parsed = urlparse(candidate)
        candidate = unquote(parsed.path or "")
        if len(candidate) >= 3 and candidate[0] == "/" and candidate[2] == ":" and candidate[1].isalpha():
            candidate = candidate[1:]
    elif not (
        candidate.startswith("/")
        or candidate.startswith("~")
        or (len(candidate) >= 2 and candidate[1] == ":" and candidate[0].isalpha())
    ):
        from_url = _extract_preview_path(artifact_url)
        if from_url:
            candidate = from_url

    candidate = candidate.replace("\\", "/")
    if len(candidate) >= 4 and candidate[0] == "/" and candidate[2] == ":" and candidate[1].isalpha():
        candidate = candidate[1:]

    path = Path(candidate).expanduser()
    if not path.is_absolute():
        path = Path("/" + candidate.lstrip("/"))
    return path.resolve()


def _check_sensitive_path(resolved: Path) -> None:
    """Reject sensitive files using QwenPaw's FilePathToolGuardian."""
    try:
        from qwenpaw.security.tool_guard.guardians.file_guardian import (
            FilePathToolGuardian,
            _normalize_path,
        )

        guardian = FilePathToolGuardian()
        normalized = _normalize_path(str(resolved))
        # pylint: disable=protected-access
        if guardian._is_sensitive(normalized):
            raise HTTPException(
                status_code=403,
                detail="SENSITIVE_FILE_BLOCKED",
            )
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        logger.warning("Sensitive path guard check failed: %s", exc)


def _check_attachment_path(resolved: Path) -> None:
    """Validate an attachment path using QwenPaw's preview security policy."""
    try:
        from qwenpaw.app.routers.files import _check_path

        reason = _check_path(resolved)
        if reason:
            raise HTTPException(status_code=403, detail=reason)
    except HTTPException:
        raise
    except ImportError:
        _check_sensitive_path(resolved)


def _resolve_memory_candidate(workspace_dir: Path, source: str, raw_path: str) -> Path:
    """Resolve a profile or memory markdown file inside ``workspace_dir``."""
    from qwenpaw.services.workspace_files import (
        InvalidWorkspacePath,
        resolve_workspace_path,
    )

    cleaned = raw_path.strip().replace("\\", "/").lstrip("/")
    if not cleaned:
        raise HTTPException(status_code=400, detail="Path is empty")

    if source == "profile":
        try:
            return resolve_workspace_path(workspace_dir, cleaned)
        except InvalidWorkspacePath as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    memory_root = workspace_dir / "memory"
    candidates = [cleaned]
    if not cleaned.lower().endswith(".md"):
        candidates.append(f"{cleaned}.md")

    roots = [memory_root]
    if source == "digest":
        roots = [memory_root / "digest", memory_root]
    elif source == "daily":
        roots = [memory_root / "daily", memory_root]

    first_valid: Optional[Path] = None
    for base in roots:
        for rel in candidates:
            try:
                resolved = resolve_workspace_path(base, rel)
            except InvalidWorkspacePath:
                continue
            if first_valid is None:
                first_valid = resolved
            if resolved.is_file():
                return resolved

    if first_valid is not None:
        return first_valid
    raise HTTPException(status_code=400, detail="Invalid memory file path")


async def resolve_target_path(
    request: Request,
    payload: OpenLocalFileRequest,
) -> Path:
    """Resolve and validate the local filesystem path for *payload*."""
    if payload.source not in _SUPPORTED_SOURCES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file source: {payload.source}",
        )

    if payload.source == "attachment":
        resolved = _normalize_attachment_path(payload.path, payload.artifact_url)
        _check_attachment_path(resolved)
    else:
        from qwenpaw.app.agent_context import get_agent_for_request
        from qwenpaw.app.routers.workspace import _resolve_files_root
        from qwenpaw.services.workspace_files import (
            InvalidWorkspacePath,
            resolve_workspace_path,
        )

        workspace = await get_agent_for_request(request)
        if payload.source == "workspace":
            files_root = await _resolve_files_root(
                request,
                workspace,
                payload.root or "project",
            )
            try:
                resolved = resolve_workspace_path(files_root, payload.path)
            except InvalidWorkspacePath as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        else:
            workspace_dir = Path(workspace.workspace_dir).expanduser().resolve()
            resolved = _resolve_memory_candidate(
                workspace_dir,
                payload.source,
                payload.path,
            )
        _check_sensitive_path(resolved)

    if not resolved.exists() or not resolved.is_file():
        raise HTTPException(status_code=404, detail="File not found")

    return resolved


def _normalize_win_path(target_str: str) -> str:
    """Return a clean Windows path without extended prefix when under MAX_PATH."""
    win_path = os.path.normpath(target_str).replace("/", "\\")
    if win_path.startswith("\\\\?\\") and not win_path.startswith("\\\\?\\UNC\\"):
        stripped = win_path[4:]
        if len(stripped) < 260:
            win_path = stripped
    return win_path


def _win_shell_execute(file: str, params: Optional[str] = None) -> None:
    """Invoke Win32 ShellExecuteW with SW_SHOWNORMAL, bypassing Popen SW_HIDE."""
    import ctypes
    from ctypes import wintypes

    shell32 = ctypes.windll.shell32
    shell32.ShellExecuteW.argtypes = [
        wintypes.HWND,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        ctypes.c_int,
    ]
    shell32.ShellExecuteW.restype = ctypes.c_void_p
    ret = shell32.ShellExecuteW(None, "open", file, params, None, 1)
    if not ret or int(ret) <= 32:
        raise RuntimeError(f"ShellExecuteW failed with code {ret}")


def _win_reveal_in_explorer(target_str: str) -> None:
    """Reveal *target_str* in Windows Explorer without hitting Popen SW_HIDE."""
    import ctypes
    from ctypes import wintypes

    win_path = _normalize_win_path(target_str)
    ole32 = ctypes.windll.ole32
    shell32 = ctypes.windll.shell32

    # COINIT_APARTMENTTHREADED (0x2) | COINIT_DISABLE_OLE1DDE (0x4)
    hr = ole32.CoInitializeEx(None, 0x2 | 0x4)
    should_uninit = hr in (0, 1)
    try:
        shell32.ILCreateFromPathW.argtypes = [wintypes.LPCWSTR]
        shell32.ILCreateFromPathW.restype = ctypes.c_void_p
        shell32.SHOpenFolderAndSelectItems.argtypes = [
            ctypes.c_void_p,
            wintypes.UINT,
            ctypes.c_void_p,
            wintypes.DWORD,
        ]
        shell32.SHOpenFolderAndSelectItems.restype = ctypes.c_long
        shell32.ILFree.argtypes = [ctypes.c_void_p]
        shell32.ILFree.restype = None

        pidl = shell32.ILCreateFromPathW(win_path)
        if pidl:
            try:
                if shell32.SHOpenFolderAndSelectItems(pidl, 0, None, 0) == 0:
                    return
            finally:
                shell32.ILFree(pidl)
    except Exception as exc:  # noqa: BLE001
        logger.debug("SHOpenFolderAndSelectItems fallback to ShellExecuteW: %s", exc)
    finally:
        if should_uninit:
            ole32.CoUninitialize()

    import ntpath

    explorer = ntpath.join(
        os.environ.get("WINDIR", r"C:\Windows"),
        "explorer.exe",
    )
    _win_shell_execute(explorer, f'/select,"{win_path}"')


def launch_local_path(
    target: Path,
    action: Literal["open", "reveal"] = "open",
    *,
    platform: Optional[str] = None,
) -> None:
    """Open *target* with the OS default app or reveal it in the file manager."""
    plat = platform or sys.platform
    target_str = str(target)

    if plat == "darwin":
        cmd = ["open", "-R", target_str] if action == "reveal" else ["open", target_str]
        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        if proc.poll() not in (None, 0):
            raise RuntimeError(f"open exited with code {proc.returncode}")
        return

    if plat.startswith("win"):
        if action == "reveal":
            _win_reveal_in_explorer(target_str)
            return
        win_path = _normalize_win_path(target_str)
        startfile = getattr(os, "startfile", None)
        if startfile is None:
            raise RuntimeError("os.startfile is unavailable on this platform")
        try:
            startfile(win_path)
        except OSError as exc:
            # WinError 1155: No application associated with the file extension.
            if getattr(exc, "winerror", None) == 1155:
                _win_shell_execute(
                    "rundll32.exe",
                    f"shell32.dll,OpenAs_RunDLL {win_path}",
                )
                return
            raise
        return

    open_target = str(target.parent) if action == "reveal" else target_str
    proc = subprocess.Popen(
        ["xdg-open", open_target],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    if proc.poll() not in (None, 0):
        raise RuntimeError(f"xdg-open exited with code {proc.returncode}")


def build_router() -> APIRouter:
    """Build the FastAPI router mounted at ``/api/newdee-local-opener``."""
    router = APIRouter()

    @router.get("/status")
    async def status() -> dict[str, Any]:
        hub = is_hub_mode()
        plat = sys.platform
        return {
            "supported": not hub,
            "is_hub": hub,
            "platform": plat,
            "reveal_label": _reveal_label(plat),
        }

    @router.post("/open")
    async def open_local_file(
        request: Request,
        payload: OpenLocalFileRequest,
    ) -> dict[str, Any]:
        if is_hub_mode():
            raise HTTPException(
                status_code=403,
                detail="Local file open is unavailable in Hub mode",
            )

        target = await resolve_target_path(request, payload)
        try:
            await asyncio.to_thread(launch_local_path, target, payload.action)
        except FileNotFoundError as exc:
            raise HTTPException(
                status_code=500,
                detail=f"OS launcher command not found: {exc}",
            ) from exc
        except Exception as exc:  # noqa: BLE001
            logger.warning("Failed to %s local file %s: %s", payload.action, target, exc)
            raise HTTPException(
                status_code=500,
                detail=f"Failed to open local file: {exc}",
            ) from exc

        return {
            "ok": True,
            "action": payload.action,
            "path": str(target),
        }

    return router


class LocalOpenerPlugin:
    """QwenPaw plugin exposing local OS file open & reveal endpoints."""

    plugin_id = PLUGIN_ID

    def register(self, api: PluginApi) -> None:
        """Mount HTTP endpoints under ``/api/newdee-local-opener``."""
        api.register_http_router(
            build_router(),
            prefix=API_PREFIX,
            tags=[PLUGIN_ID],
        )
        logger.info("[%s] registered HTTP router at /api%s", PLUGIN_ID, API_PREFIX)


plugin = LocalOpenerPlugin()
