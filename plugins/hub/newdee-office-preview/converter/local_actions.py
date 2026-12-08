# -*- coding: utf-8 -*-
"""Local OS actions behind the preview drawer: open, reveal and save a copy.

The Console renders the drawer inside a webview where ``window.open`` and
``<a download>`` are silently ignored, so these actions are performed by the
plugin process, which runs next to the host backend on the same machine.

Only existing paths are accepted; nothing else is validated, because the host
already exposes the same files through ``/files/preview`` and
``/workspace/file-download``.
"""

from __future__ import annotations

import logging
import os
import platform
import shutil
import subprocess
from pathlib import Path

logger = logging.getLogger(__name__)

__all__ = ["LocalActionError", "open_local", "reveal_in_folder", "save_copy"]


class LocalActionError(RuntimeError):
    """Raised when a local action cannot be performed."""

    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code = code
        self.status = status


def _normalise(path: str) -> Path:
    text = (path or "").strip().strip('"')
    if not text:
        raise LocalActionError("empty_path", "缺少文件路径。")
    # Windows long-path prefix is not understood by Explorer or startfile.
    if text.startswith("\\\\?\\"):
        text = text[4:]
    return Path(os.path.expanduser(text))


def _require_existing(path: Path) -> Path:
    if not path.exists():
        raise LocalActionError(
            "not_found",
            f"找不到本地文件：{path}",
            status=404,
        )
    return path


def _require_file(path: Path) -> Path:
    _require_existing(path)
    if not path.is_file():
        raise LocalActionError("not_a_file", f"不是文件：{path}")
    return path


def _spawn(command: list[str]) -> None:
    logger.info("Local action: %s", command)
    try:
        subprocess.Popen(
            command,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except OSError as exc:  # pragma: no cover - platform dependent
        raise LocalActionError("spawn_failed", f"无法启动系统程序：{exc}") from exc


def open_local(path: str) -> str:
    """Open the file with the system default application."""

    target = _require_file(_normalise(path))
    system = platform.system()
    if system == "Windows":
        try:
            os.startfile(str(target))  # type: ignore[attr-defined]
        except OSError as exc:
            raise LocalActionError("open_failed", f"无法打开文件：{exc}") from exc
    elif system == "Darwin":
        _spawn(["open", str(target)])
    else:
        _spawn(["xdg-open", str(target)])
    return str(target)


def reveal_in_folder(path: str) -> str:
    """Open the containing folder in the system file manager.

    ``explorer /select,<file>`` is not used: it returns success without
    showing a window in this environment, while ``os.startfile`` reliably
    does (the same mechanism that opens the file itself).
    """

    target = _require_existing(_normalise(path))
    folder = target if target.is_dir() else target.parent
    system = platform.system()
    if system == "Windows":
        try:
            os.startfile(str(folder))  # type: ignore[attr-defined]
        except OSError as exc:
            raise LocalActionError("open_failed", f"无法打开目录：{exc}") from exc
    elif system == "Darwin":
        _spawn(["open", str(folder)])
    else:
        _spawn(["xdg-open", str(folder)])
    return str(folder)


def _downloads_dir() -> Path:
    candidate = Path.home() / "Downloads"
    return candidate if candidate.is_dir() else Path.home()


def _unique(destination: Path) -> Path:
    if not destination.exists():
        return destination
    stem = destination.stem
    suffix = destination.suffix
    for index in range(1, 1000):
        candidate = destination.with_name(f"{stem} ({index}){suffix}")
        if not candidate.exists():
            return candidate
    return destination.with_name(f"{stem} ({os.getpid()}){suffix}")


def save_copy(path: str, directory: str | None = None) -> dict[str, str]:
    """Copy the original file into the downloads folder (or *directory*)."""

    source = _require_file(_normalise(path))
    target_dir = Path(directory).expanduser() if directory else _downloads_dir()
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise LocalActionError("mkdir_failed", f"无法创建目录：{exc}") from exc
    destination = _unique(target_dir / source.name)
    try:
        shutil.copy2(source, destination)
    except OSError as exc:
        raise LocalActionError("copy_failed", f"保存失败：{exc}") from exc
    return {
        "saved_path": str(destination),
        "directory": str(target_dir),
        "filename": destination.name,
    }
