# -*- coding: utf-8 -*-
"""Core logic for Newdee Marketplace: catalog fetch, download & SHA256 verify."""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import shutil
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

DEFAULT_CATALOG_URL = "https://ai.xzkingdee.com/newdee-desktop/plugins/catalog.json"
MAX_CATALOG_BYTES = 2 * 1024 * 1024
MAX_PACKAGE_BYTES = 100 * 1024 * 1024
HTTP_TIMEOUT_SEC = 15
DOWNLOAD_TIMEOUT_SEC = 60
STAGING_TTL_SEC = 1800


class MarketplaceError(RuntimeError):
    """Domain error mapped to HTTP responses."""

    def __init__(self, code: str, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


def catalog_url() -> str:
    raw = (os.environ.get("NEWDEE_MARKETPLACE_CATALOG_URL") or "").strip()
    return raw or DEFAULT_CATALOG_URL


def _validate_http_url(url: str) -> str:
    parsed = urllib.parse.urlsplit(url.strip())
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise MarketplaceError("invalid_url", f"无效的下载地址：{url}", status=400)
    return parsed.geturl()


def _parse_version_key(version: str) -> tuple[tuple[int, int, str], ...]:
    """Parse a version string into a comparable tuple."""
    parts = re.split(r"[.\-+_]", (version or "").strip())
    tokens: list[tuple[int, int, str]] = []
    for part in parts:
        if not part:
            continue
        match = re.fullmatch(r"(\d+)([a-zA-Z]+.*)?", part)
        if match:
            num = int(match.group(1))
            suffix = (match.group(2) or "").lower()
            # Release segment (no suffix) ranks higher than pre-release suffix.
            tokens.append((1 if not suffix else 0, num, suffix))
        else:
            tokens.append((0, 0, part.lower()))
    return tuple(tokens)


def compare_versions(left: str, right: str) -> int:
    """Return -1 if left < right, 0 if equal, 1 if left > right."""
    a = _parse_version_key(left)
    b = _parse_version_key(right)
    if a < b:
        return -1
    if a > b:
        return 1
    return 0


_lock = threading.Lock()
_cached_catalog: dict[str, Any] | None = None
_staged_entries: dict[str, tuple[float, Path, Path]] = {}


def _http_get_bytes(url: str, *, timeout: int, max_bytes: int) -> bytes:
    safe_url = _validate_http_url(url)
    req = urllib.request.Request(
        safe_url,
        headers={
            "User-Agent": "NewdeeMarketplace/1.0",
            "Accept": "application/json, application/zip, */*",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", 200)
            if status >= 400:
                raise MarketplaceError(
                    "upstream_http_error",
                    f"远端服务返回 HTTP {status}",
                    status=502,
                )
            chunks: list[bytes] = []
            total = 0
            while True:
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise MarketplaceError(
                        "payload_too_large",
                        "下载文件超过大小限制。",
                        status=413,
                    )
                chunks.append(chunk)
            return b"".join(chunks)
    except MarketplaceError:
        raise
    except urllib.error.HTTPError as exc:
        raise MarketplaceError(
            "upstream_http_error",
            f"请求远端插件源失败（HTTP {exc.code}）。",
            status=502,
        ) from exc
    except urllib.error.URLError as exc:
        raise MarketplaceError(
            "network_error",
            f"无法连接插件源：{exc.reason}",
            status=502,
        ) from exc
    except TimeoutError as exc:
        raise MarketplaceError(
            "network_timeout",
            "连接插件源超时，请稍后重试。",
            status=504,
        ) from exc


def fetch_catalog(*, force_refresh: bool = True) -> dict[str, Any]:
    """Fetch and normalise the remote read-only plugin catalog."""
    global _cached_catalog
    url = catalog_url()
    if not force_refresh:
        with _lock:
            if _cached_catalog is not None and _cached_catalog.get("catalog_url") == url:
                return _cached_catalog

    raw = _http_get_bytes(url, timeout=HTTP_TIMEOUT_SEC, max_bytes=MAX_CATALOG_BYTES)
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise MarketplaceError(
            "invalid_catalog",
            f"插件清单 catalog.json 格式无效：{exc}",
            status=502,
        ) from exc

    if not isinstance(data, dict) or not isinstance(data.get("plugins"), list):
        raise MarketplaceError(
            "invalid_catalog",
            "插件清单缺少有效的 plugins 列表。",
            status=502,
        )

    base_dir = url.rsplit("/", 1)[0] if "/" in url else url
    plugins: list[dict[str, Any]] = []
    for item in data["plugins"]:
        if not isinstance(item, dict):
            continue
        pid = str(item.get("id") or "").strip()
        version = str(item.get("version") or "").strip()
        download_url = str(item.get("download_url") or "").strip()
        if not pid or not version or not download_url:
            continue
        if not re.match(r"^https?://", download_url, re.IGNORECASE):
            download_url = f"{base_dir}/{download_url.lstrip('/')}"
        plugins.append(
            {
                "id": pid,
                "name": str(item.get("name") or pid),
                "version": version,
                "type": str(item.get("type") or "general"),
                "author": str(item.get("author") or "Newdee"),
                "description": str(item.get("description") or ""),
                "changelog": str(item.get("changelog") or ""),
                "min_qwenpaw_version": str(item.get("min_qwenpaw_version") or ""),
                "has_frontend": bool(item.get("has_frontend", False)),
                "download_url": _validate_http_url(download_url),
                "filename": str(item.get("filename") or f"{pid}-{version}.zip"),
                "sha256": str(item.get("sha256") or "").strip().lower(),
                "size": int(item.get("size") or 0),
                "conflicts": [
                    str(c).strip()
                    for c in (item.get("conflicts") or [])
                    if isinstance(c, str) and c.strip()
                ],
            },
        )

    normalised = {
        "ok": True,
        "catalog_url": url,
        "updated_at": str(data.get("generated_at") or data.get("updated_at") or ""),
        "plugins": plugins,
    }
    with _lock:
        _cached_catalog = normalised
    return normalised


def _prune_expired_locked(now: float) -> None:
    expired = [
        token
        for token, (created_at, _, _) in _staged_entries.items()
        if now - created_at > STAGING_TTL_SEC
    ]
    for token in expired:
        _, stage_dir, _ = _staged_entries.pop(token)
        shutil.rmtree(stage_dir, ignore_errors=True)


def _verify_zip_manifest(zip_path: Path, expected_id: str) -> None:
    if not zipfile.is_zipfile(zip_path):
        raise MarketplaceError("invalid_zip", "下载的文件不是有效的 ZIP 压缩包。", status=502)

    with zipfile.ZipFile(zip_path, "r") as archive:
        names = archive.namelist()
        candidates = [f"{expected_id}/plugin.json", "plugin.json"]
        manifest_name = next((name for name in candidates if name in names), None)
        if not manifest_name:
            manifest_name = next(
                (name for name in names if name.endswith("/plugin.json") and name.count("/") == 1),
                None,
            )
        if not manifest_name:
            raise MarketplaceError(
                "invalid_plugin_zip",
                "ZIP 包内缺少 plugin.json。",
                status=502,
            )
        manifest = json.loads(archive.read(manifest_name).decode("utf-8"))
        actual_id = str(manifest.get("id") or "").strip()
        if actual_id != expected_id:
            raise MarketplaceError(
                "plugin_id_mismatch",
                f"插件 ID 不匹配：期望 {expected_id}，实际为 {actual_id}。",
                status=502,
            )


def _safe_extract_zip(zip_path: Path, dest_dir: Path, expected_id: str) -> Path:
    """Safely extract *zip_path* into *dest_dir* and return the plugin dir."""
    dest_root = dest_dir.resolve()
    dest_root.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "r") as archive:
        for info in archive.infolist():
            member_path = Path(info.filename)
            if member_path.is_absolute() or ".." in member_path.parts:
                raise MarketplaceError(
                    "invalid_plugin_zip",
                    "ZIP 包内包含非法路径。",
                    status=502,
                )
            # Skip symlinks (mode S_IFLNK = 0o120000) for safety.
            if (info.external_attr >> 16) & 0o170000 == 0o120000:
                continue
            target = (dest_root / member_path).resolve()
            if target != dest_root and dest_root not in target.parents:
                raise MarketplaceError(
                    "invalid_plugin_zip",
                    "ZIP 包内路径越界。",
                    status=502,
                )
            if info.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info, "r") as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst)

    candidate = dest_root / expected_id
    if (candidate / "plugin.json").is_file():
        return candidate
    if (dest_root / "plugin.json").is_file():
        return dest_root
    for child in sorted(dest_root.iterdir()):
        if child.is_dir() and (child / "plugin.json").is_file():
            return child
    raise MarketplaceError("invalid_plugin_zip", "解压后未找到 plugin.json。", status=502)


def prepare_install(plugin_id: str) -> dict[str, Any]:
    """Download and verify a catalog plugin ZIP into a temporary staging dir."""
    catalog = fetch_catalog(force_refresh=False)
    entry = next((item for item in catalog["plugins"] if item["id"] == plugin_id), None)
    if entry is None:
        catalog = fetch_catalog(force_refresh=True)
        entry = next((item for item in catalog["plugins"] if item["id"] == plugin_id), None)
    if entry is None:
        raise MarketplaceError("plugin_not_found", f"插件市场中未找到插件：{plugin_id}", status=404)

    payload = _http_get_bytes(
        entry["download_url"],
        timeout=DOWNLOAD_TIMEOUT_SEC,
        max_bytes=MAX_PACKAGE_BYTES,
    )
    actual_sha256 = hashlib.sha256(payload).hexdigest().lower()
    expected_sha256 = entry["sha256"]
    if expected_sha256 and actual_sha256 != expected_sha256:
        raise MarketplaceError(
            "checksum_mismatch",
            "安装包 SHA256 校验失败，文件可能已损坏或未同步完成。",
            status=502,
        )

    stage_dir = Path(tempfile.mkdtemp(prefix="newdee-mkt-"))
    safe_filename = Path(entry["filename"]).name or f"{plugin_id}.zip"
    if not safe_filename.endswith(".zip"):
        safe_filename = f"{safe_filename}.zip"
    zip_path = stage_dir / safe_filename

    try:
        zip_path.write_bytes(payload)
        _verify_zip_manifest(zip_path, plugin_id)
        plugin_dir = _safe_extract_zip(zip_path, stage_dir / "unpacked", plugin_id)
    except Exception:
        shutil.rmtree(stage_dir, ignore_errors=True)
        raise

    token = secrets.token_urlsafe(16)
    now = time.time()
    with _lock:
        _prune_expired_locked(now)
        _staged_entries[token] = (now, stage_dir, zip_path)

    return {
        "ok": True,
        "token": token,
        "plugin_id": plugin_id,
        "version": entry["version"],
        "zip_path": str(zip_path),
        "plugin_dir": str(plugin_dir),
        "filename": safe_filename,
        "sha256": actual_sha256,
        "has_frontend": entry["has_frontend"],
        "conflicts": entry["conflicts"],
        "changelog": entry["changelog"],
    }


def get_staged_zip_path(token: str) -> Path:
    with _lock:
        item = _staged_entries.get(token)
        if not item:
            raise MarketplaceError("staging_not_found", "临时安装包不存在或已清理。", status=404)
        _, _, zip_path = item
    if not zip_path.is_file():
        raise MarketplaceError("staging_not_found", "临时安装包文件已失效。", status=404)
    return zip_path


def cleanup_staged(token: str) -> bool:
    if not token:
        return False
    with _lock:
        item = _staged_entries.pop(token, None)
    if not item:
        return False
    _, stage_dir, _ = item
    shutil.rmtree(stage_dir, ignore_errors=True)
    return True
