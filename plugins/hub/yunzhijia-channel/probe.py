# -*- coding: utf-8 -*-
"""云之家配置辅助接口：Webhook 地址校验 + 连通性测试。

前端配置面板的「测试连接」按钮调用这里，避免用户粘错地址
却要等频道启动失败才发现。
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Dict
from urllib.parse import parse_qs, urlparse

import aiohttp
from fastapi import APIRouter, Request
from pydantic import BaseModel

logger = logging.getLogger(__name__)

router = APIRouter()

# 官方网关主机后缀（允许企业私有化域名，故不强制匹配）
_KNOWN_HOST_SUFFIXES = ("yunzhijia.com", "kdweibo.com", "kdweibo.cn")

_TIMEOUT = aiohttp.ClientTimeout(total=15)


class ProbeBody(BaseModel):
    """测试连接的入参。"""

    send_msg_url: str = ""


def _mask(token: str) -> str:
    """脱敏 token，只留首尾各 4 位。"""
    if len(token) <= 8:
        return "***"
    return f"{token[:4]}***{token[-4:]}"


def _analyse(url: str) -> Dict[str, Any]:
    """解析并校验 Webhook 地址，返回结构化结果。"""
    raw = (url or "").strip()
    if not raw:
        return {
            "ok": False,
            "code": "EMPTY",
            "message": "请先填写机器人 Webhook 地址",
        }

    try:
        parsed = urlparse(raw)
    except ValueError:
        return {
            "ok": False,
            "code": "BAD_URL",
            "message": "地址格式无法解析",
        }

    if parsed.scheme not in ("http", "https"):
        return {
            "ok": False,
            "code": "BAD_SCHEME",
            "message": "地址必须以 http:// 或 https:// 开头",
        }

    host = parsed.hostname or ""
    if not host:
        return {
            "ok": False,
            "code": "NO_HOST",
            "message": "地址里没有有效的域名",
        }

    query = parse_qs(parsed.query)
    token = (query.get("yzjtoken") or [""])[0].strip()
    if not token:
        return {
            "ok": False,
            "code": "NO_TOKEN",
            "message": (
                "地址里缺少 yzjtoken 参数。请复制完整的 Webhook 地址"
                "（包含 yzjtype 与 yzjtoken）"
            ),
        }

    if "/gateway/robot/webhook/send" not in parsed.path:
        return {
            "ok": False,
            "code": "BAD_PATH",
            "message": (
                "这看起来不是机器人 Webhook 地址。"
                "正确格式形如 …/gateway/robot/webhook/send?yzjtype=…&yzjtoken=…"
            ),
        }

    official = any(
        host == suffix or host.endswith("." + suffix)
        for suffix in _KNOWN_HOST_SUFFIXES
    )
    return {
        "ok": True,
        "code": "OK",
        "host": host,
        "official_host": official,
        "token_masked": _mask(token),
        # 前端用来展示「将连接到哪里」，不暴露完整 token
        "websocket_url": f"wss://{host}/xuntong/websocket?yzjtoken=***",
    }


async def _probe_send(send_msg_url: str) -> Dict[str, Any]:
    """真发一条测试消息，验证 token 是否有效。

    这是唯一可靠的验证方式：云之家没有只读的「校验 token」接口，
    但发送接口会明确返回 success / errorCode。
    """
    payload = {
        "msgtype": 2,
        "content": "【QwenPaw 连接测试】收到本消息说明配置正确，可忽略。",
    }
    try:
        async with aiohttp.ClientSession(timeout=_TIMEOUT) as session:
            async with session.post(send_msg_url, json=payload) as resp:
                body = await resp.text()
                if resp.status != 200:
                    return {
                        "ok": False,
                        "code": f"HTTP_{resp.status}",
                        "message": f"发送测试消息失败：HTTP {resp.status}",
                        "detail": body[:300],
                    }
                try:
                    data = json.loads(body)
                except (ValueError, TypeError):
                    return {
                        "ok": True,
                        "code": "OK",
                        "message": "测试消息已发送（响应非 JSON，请到云之家确认）",
                    }
                if not data.get("success", True):
                    return {
                        "ok": False,
                        "code": str(data.get("errorCode") or "REJECTED"),
                        "message": (
                            "平台拒绝了请求："
                            f"{data.get('error') or data.get('errorCode')}"
                        ),
                    }
                return {
                    "ok": True,
                    "code": "OK",
                    "message": "测试消息已发送，请到云之家给小Q确认",
                    "msg_id": (data.get("data") or {}).get("msgId", ""),
                }
    except asyncio.TimeoutError:
        return {
            "ok": False,
            "code": "TIMEOUT",
            "message": "连接超时，请检查网络或地址",
        }
    except aiohttp.ClientError as exc:
        return {
            "ok": False,
            "code": "NETWORK",
            "message": f"网络错误：{exc}",
        }


@router.post("/probe")
async def probe_connection(body: ProbeBody) -> Dict[str, Any]:
    """校验 Webhook 地址并发送一条测试消息。"""
    info = _analyse(body.send_msg_url)
    if not info["ok"]:
        return info

    # 地址合法，再实测 token
    result = await _probe_send(body.send_msg_url.strip())
    result.update(
        {
            "host": info["host"],
            "official_host": info["official_host"],
            "token_masked": info["token_masked"],
            "websocket_url": info["websocket_url"],
        },
    )
    return result


@router.post("/validate")
async def validate_url(body: ProbeBody) -> Dict[str, Any]:
    """只做地址格式校验，不发消息。用于输入框失焦时的即时提示。"""
    return _analyse(body.send_msg_url)
