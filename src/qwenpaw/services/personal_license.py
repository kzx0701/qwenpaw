# -*- coding: utf-8 -*-
"""Offline Ed25519 device-bound request code & invite code verification.

The private signing key lives exclusively in the administrator's offline
issuance tool and is NEVER shipped with the client. The client embeds only the
Ed25519 public key to verify signed invite codes against the local machine's
device fingerprint and optional expiration timestamp.
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import uuid
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PublicKey,
)

from ..constant import WORKING_DIR

# Production Ed25519 public key (raw 32-byte key encoded in base64).
DEFAULT_PERSONAL_PUBLIC_KEY_B64 = (
    "4vebxHvRR7cL268LpaVFEadDA61R5gxMi6J6oSx6tMg="
)
_PUBLIC_KEY_ENV = "NEWDEE_PERSONAL_PUBLIC_KEY"

REQUEST_PREFIX = "NDREQ1"
INVITE_PREFIX = "ND1"
BUILTIN_TEST_INVITE_CODE = "NEWDEE2026"

_PLUGIN_DIR = WORKING_DIR / "plugin-data" / "newdee-enterprise-hub"
FALLBACK_DEVICE_ID_PATH = _PLUGIN_DIR / "personal_device_id"

_WHITESPACE_RE = re.compile(r"\s+")
_PHONE_RE = re.compile(r"^[0-9+\-\s()]{5,32}$")
_INVITE_TOKEN_RE = re.compile(r"ND1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
_REQUEST_TOKEN_RE = re.compile(r"NDREQ1\.[A-Za-z0-9_-]+\.[0-9a-fA-F]{8}")
_BUILTIN_TEST_RE = re.compile(rf"(?<![A-Za-z0-9]){BUILTIN_TEST_INVITE_CODE}(?![A-Za-z0-9])", re.IGNORECASE)


class PersonalLicenseError(RuntimeError):
    """Stable machine-readable error code for personal licensing."""


@dataclass(frozen=True)
class PersonalRequestArtifact:
    request_code: str
    filename: str
    file_content: str
    device_id_preview: str
    created_at: int


@dataclass(frozen=True)
class PersonalLicenseClaims:
    device_id: str
    company: str
    username: str
    phone: str
    issued_at: int
    expires_at: int | None

    @property
    def is_expired(self) -> bool:
        if self.expires_at is None or self.expires_at <= 0:
            return False
        return time.time() > self.expires_at

    def to_status_dict(self) -> dict[str, Any]:
        return {
            "valid": not self.is_expired,
            "expired": self.is_expired,
            "company": self.company,
            "username": self.username,
            "phone": self.phone,
            "expiresAt": self.expires_at,
        }


def _b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64u_decode(token: str) -> bytes:
    padded = token + "=" * (-len(token) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def _canonical_json(payload: dict[str, Any]) -> bytes:
    return json.dumps(
        payload,
        ensure_ascii=False,
        separators=(",", ":"),
        sort_keys=True,
    ).encode("utf-8")


def _read_os_machine_id() -> str | None:
    if sys.platform == "darwin":
        try:
            output = subprocess.check_output(
                ["ioreg", "-rd1", "-c", "IOPlatformExpertDevice"],
                text=True,
                timeout=3,
                stderr=subprocess.DEVNULL,
            )
            match = re.search(
                r'"IOPlatformUUID"\s*=\s*"([^"]+)"',
                output,
            )
            if match and match.group(1).strip():
                return f"darwin:{match.group(1).strip()}"
        except Exception:
            pass
    elif sys.platform == "win32":
        try:
            import winreg  # type: ignore[import-not-found]

            with winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE,
                r"SOFTWARE\Microsoft\Cryptography",
            ) as key:
                value, _ = winreg.QueryValueEx(key, "MachineGuid")
                if isinstance(value, str) and value.strip():
                    return f"win32:{value.strip()}"
        except Exception:
            pass
    else:
        for candidate in (
            Path("/etc/machine-id"),
            Path("/var/lib/dbus/machine-id"),
        ):
            try:
                value = candidate.read_text(encoding="utf-8").strip()
                if value:
                    return f"linux:{value}"
            except OSError:
                continue
    return None


def _load_or_create_fallback_id(path: Path = FALLBACK_DEVICE_ID_PATH) -> str:
    try:
        existing = path.read_text(encoding="utf-8").strip()
        if existing:
            return existing
    except OSError:
        pass
    generated = uuid.uuid4().hex
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(generated, encoding="utf-8")
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
    except OSError:
        pass
    return generated


def get_device_id(fallback_path: Path = FALLBACK_DEVICE_ID_PATH) -> str:
    """Return a stable 32-hex-char device fingerprint for this machine."""
    raw = _read_os_machine_id()
    if not raw:
        raw = f"fallback:{_load_or_create_fallback_id(fallback_path)}"
    return hashlib.sha256(
        f"newdee-personal-v1:{raw}".encode("utf-8"),
    ).hexdigest()[:32]


def _load_public_key(public_key_b64: str | None = None) -> Ed25519PublicKey:
    raw_b64 = (
        public_key_b64
        or os.environ.get(_PUBLIC_KEY_ENV, "").strip()
        or DEFAULT_PERSONAL_PUBLIC_KEY_B64
    )
    raw = base64.b64decode(raw_b64.encode("ascii"))
    return Ed25519PublicKey.from_public_bytes(raw)


def _normalize_applicant_fields(
    company: str,
    username: str,
    phone: str,
) -> tuple[str, str, str]:
    clean_company = str(company or "").strip()
    clean_username = str(username or "").strip()
    clean_phone = str(phone or "").strip()
    if not clean_company or len(clean_company) > 120:
        raise PersonalLicenseError("invalid_applicant_company")
    if not clean_username or len(clean_username) > 80:
        raise PersonalLicenseError("invalid_applicant_username")
    if not clean_phone or not _PHONE_RE.fullmatch(clean_phone):
        raise PersonalLicenseError("invalid_applicant_phone")
    return clean_company, clean_username, clean_phone


def _safe_filename_part(value: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\s]+', "_", value).strip("._")
    return cleaned[:40] or "user"


def build_personal_request(
    company: str,
    username: str,
    phone: str,
    *,
    device_id: str | None = None,
    now_ts: int | None = None,
) -> PersonalRequestArtifact:
    """Generate a copyable request code and downloadable request file."""
    clean_company, clean_username, clean_phone = _normalize_applicant_fields(
        company,
        username,
        phone,
    )
    resolved_device_id = device_id or get_device_id()
    created_at = int(now_ts if now_ts is not None else time.time())
    payload = {
        "v": 1,
        "d": resolved_device_id,
        "c": clean_company,
        "u": clean_username,
        "p": clean_phone,
        "t": created_at,
    }
    payload_bytes = _canonical_json(payload)
    payload_b64 = _b64u_encode(payload_bytes)
    checksum = hashlib.sha256(
        f"{REQUEST_PREFIX}.{payload_b64}".encode("ascii"),
    ).hexdigest()[:8]
    request_code = f"{REQUEST_PREFIX}.{payload_b64}.{checksum}"

    dt_utc = datetime.fromtimestamp(created_at, tz=timezone.utc).astimezone()
    date_tag = dt_utc.strftime("%Y%m%d")
    time_display = dt_utc.strftime("%Y-%m-%d %H:%M:%S")
    filename = f"新小蝶激活申请_{_safe_filename_part(clean_username)}_{date_tag}.txt"
    device_preview = resolved_device_id[:8]
    file_content = "\n".join(
        [
            "# 新小蝶个人用户激活申请文件",
            f"公司名称: {clean_company}",
            f"用户名: {clean_username}",
            f"手机号: {clean_phone}",
            f"申请时间: {time_display}",
            f"设备标识: {device_preview}...",
            "",
            "--- 请将本文件或下方完整申请码发送给管理员 ---",
            request_code,
            "",
        ],
    )
    return PersonalRequestArtifact(
        request_code=request_code,
        filename=filename,
        file_content=file_content,
        device_id_preview=device_preview,
        created_at=created_at,
    )


def decode_personal_request(request_code: str) -> dict[str, Any]:
    """Decode and validate checksum of a personal request code."""
    compact = _WHITESPACE_RE.sub("", str(request_code or ""))
    parts = compact.split(".")
    if len(parts) != 3 or parts[0] != REQUEST_PREFIX:
        raise PersonalLicenseError("invalid_request_code")
    _, payload_b64, checksum = parts
    expected = hashlib.sha256(
        f"{REQUEST_PREFIX}.{payload_b64}".encode("ascii"),
    ).hexdigest()[:8]
    if checksum != expected:
        raise PersonalLicenseError("invalid_request_code")
    try:
        data = json.loads(_b64u_decode(payload_b64).decode("utf-8"))
    except Exception as exc:
        raise PersonalLicenseError("invalid_request_code") from exc
    if not isinstance(data, dict) or data.get("v") != 1:
        raise PersonalLicenseError("invalid_request_code")
    return data


def extract_invite_code(raw_text: str) -> str:
    """Extract an ND1 invite token (or built-in test code) from raw text or file."""
    raw = str(raw_text or "")
    invite_match = _INVITE_TOKEN_RE.search(raw)
    if invite_match:
        return invite_match.group(0)
    if _BUILTIN_TEST_RE.search(raw):
        return BUILTIN_TEST_INVITE_CODE
    compact = _WHITESPACE_RE.sub("", raw)
    if not compact:
        raise PersonalLicenseError("invalid_invite_code")
    if compact.upper() == BUILTIN_TEST_INVITE_CODE:
        return BUILTIN_TEST_INVITE_CODE
    if _REQUEST_TOKEN_RE.search(raw) or compact.startswith(f"{REQUEST_PREFIX}."):
        raise PersonalLicenseError("invalid_invite_code_is_request")
    return compact


def verify_personal_invite_code(
    invite_code: str,
    *,
    device_id: str | None = None,
    public_key_b64: str | None = None,
    now_ts: float | None = None,
    allow_expired: bool = False,
) -> PersonalLicenseClaims:
    """Verify Ed25519 signature, device binding, and optional expiration."""
    compact = extract_invite_code(invite_code)
    if compact == BUILTIN_TEST_INVITE_CODE:
        resolved_device = device_id or get_device_id()
        current_ts = int(time.time() if now_ts is None else now_ts)
        return PersonalLicenseClaims(
            device_id=resolved_device,
            company="江苏新蝶数字科技有限公司",
            username="新小蝶",
            phone="无",
            issued_at=current_ts,
            expires_at=None,
        )

    parts = compact.split(".")
    if len(parts) != 3 or parts[0] != INVITE_PREFIX:
        raise PersonalLicenseError("invalid_invite_code")
    _, payload_b64, sig_b64 = parts

    signing_input = f"{INVITE_PREFIX}.{payload_b64}".encode("ascii")
    try:
        signature = _b64u_decode(sig_b64)
        payload_bytes = _b64u_decode(payload_b64)
        public_key = _load_public_key(public_key_b64)
        public_key.verify(signature, signing_input)
        payload = json.loads(payload_bytes.decode("utf-8"))
    except (InvalidSignature, ValueError, TypeError, UnicodeDecodeError) as exc:
        raise PersonalLicenseError("invalid_invite_code") from exc

    if not isinstance(payload, dict) or payload.get("v") != 1:
        raise PersonalLicenseError("invalid_invite_code")

    token_device = str(payload.get("d") or "").strip()
    company = str(payload.get("c") or "").strip()
    username = str(payload.get("u") or "").strip()
    phone = str(payload.get("p") or "").strip()
    issued_at_raw = payload.get("iat")
    expires_raw = payload.get("exp")

    if not token_device or not company or not username or not phone:
        raise PersonalLicenseError("invalid_invite_code")
    if not isinstance(issued_at_raw, int) or isinstance(issued_at_raw, bool):
        raise PersonalLicenseError("invalid_invite_code")

    expires_at: int | None
    if expires_raw is None or expires_raw == 0:
        expires_at = None
    elif (
        isinstance(expires_raw, int)
        and not isinstance(expires_raw, bool)
        and expires_raw > 0
    ):
        expires_at = expires_raw
    else:
        raise PersonalLicenseError("invalid_invite_code")

    expected_device = device_id or get_device_id()
    if token_device != expected_device:
        raise PersonalLicenseError("invite_code_device_mismatch")

    claims = PersonalLicenseClaims(
        device_id=token_device,
        company=company,
        username=username,
        phone=phone,
        issued_at=issued_at_raw,
        expires_at=expires_at,
    )
    current_ts = time.time() if now_ts is None else now_ts
    if (
        not allow_expired
        and claims.expires_at is not None
        and current_ts > claims.expires_at
    ):
        raise PersonalLicenseError("invite_code_expired")

    return claims
