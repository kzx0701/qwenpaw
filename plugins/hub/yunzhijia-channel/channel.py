# -*- coding: utf-8 -*-
"""云之家（YunZhiJia）对话机器人频道。

协议要点（均为实测确认，与官方文档有出入处以实测为准）：

1. **凭据只有一个**：机器人详情页的 Webhook 地址
   ``https://<host>/gateway/robot/webhook/send?yzjtype=&yzjtoken=``
   其中的 ``yzjtoken`` 同时用于出站 POST 和入站 WS 认证。

2. **入站走 WebSocket 长连接**（免公网、免内网穿透）：
   由 sendMsgUrl 推导 ``wss://<host>/xuntong/websocket?yzjtoken=``。
   连上后首帧固定 ``{"success":true,"cmd":"auth"}``。

3. **入站报文**形如::

       {"cmd":"directPush","type":"robotMessage",
        "msg":{content,msgId,robotId,operatorOpenid,operatorName,
               groupId,groupType,msgType,time,msgParam}}

   - ``msgParam`` 是**字符串形式的 JSON**，需二次 ``json.loads``；
   - 个人机器人的私聊也带 ``groupType=3``，**不能**用它判断群聊/私聊，
     而应看 ``groupId`` 是否以 ``BOT-`` 开头。

4. **出站**：POST 到 sendMsgUrl，``msgtype:2`` + ``content``；
   引用回复用 ``param`` + ``paramType:3``。响应体直接带 ``msgId``。

5. **超长**：实测上限约 5000 字，超出返回 HTTP 200 但
   ``errorCode:1401002``——HTTP 200 不代表成功，必须查响应体。
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from pathlib import Path
from typing import Any, Dict, Optional
from urllib.parse import parse_qs, quote, urlparse

import aiohttp
import websockets

from qwenpaw.app.channels.base import (
    BaseChannel,
    ContentType,
    OnReplySent,
    ProcessHandler,
    TextContent,
)
from qwenpaw.app.channels.renderer import ChannelDisplayConfig

logger = logging.getLogger(__name__)

# 入站去重窗口（Webhook 与 WS 双入口时同一条消息可能到两次）
_DEDUPE_TTL_SEC = 600
# 单条文本上限，超出即分片（平台实测约 5000 字）
_DEFAULT_MAX_CHARS = 4000
# 逐条发送最小间隔，规避平台频控
_DEFAULT_SEND_INTERVAL = 1.2
# 重连退避（秒）
_RECONNECT_DELAYS = (1, 2, 5, 10, 30, 60)

# 同一 yzjtoken 在全进程内只允许一条 WS 长连接。
# 实测：第二个连接会让服务端主动断开第一个（close 1005），
# 若多个智能体各自启用同一机器人，会互相踢下线、谁都收不全。
_ACTIVE_TOKENS: Dict[str, str] = {}
_TOKEN_LOCK = asyncio.Lock()


class YunZhiJiaChannel(BaseChannel):
    """云之家个人/群对话机器人频道。"""

    channel = "yunzhijia"

    def __init__(
        self,
        process: ProcessHandler,
        enabled: bool = False,
        send_msg_url: str = "",
        dm_scope: str = "chat",
        reply_with_quote: bool = True,
        max_chars: int = _DEFAULT_MAX_CHARS,
        send_interval: float = _DEFAULT_SEND_INTERVAL,
        bot_prefix: str = "",
        access_control_dm: bool = False,
        access_control_group: bool = False,
        send_progress_notice: bool = True,
        require_mention: bool = False,
        on_reply_sent: OnReplySent = None,
        display_config: ChannelDisplayConfig | None = None,
        no_text_debounce: bool = True,
        workspace_dir: Optional[Path] = None,
        **kwargs: Any,
    ):
        # 访问控制字段必须交给基类，否则配置面板的开关等于摆设
        super().__init__(
            process,
            on_reply_sent=on_reply_sent,
            display_config=display_config,
            no_text_debounce=no_text_debounce,
            access_control_dm=access_control_dm,
            access_control_group=access_control_group,
            require_mention=require_mention,
        )
        self.enabled = enabled
        self.send_msg_url = (send_msg_url or "").strip()
        self.dm_scope = (dm_scope or "chat").lower()
        self.reply_with_quote = bool(reply_with_quote)
        self.max_chars = int(max_chars or _DEFAULT_MAX_CHARS)
        self.send_interval = float(send_interval or _DEFAULT_SEND_INTERVAL)
        self.bot_prefix = bot_prefix
        self.send_progress_notice = bool(send_progress_notice)
        # 每个 session 最近一次「处理中」的时间，避免连发
        self._notice_at: Dict[str, float] = {}
        # 用工作区目录区分不同智能体，作为 token 占用者标识
        self._owner_id = (
            str(workspace_dir.expanduser().resolve())
            if workspace_dir
            else f"pid:{os.getpid()}:{id(self)}"
        )

        # 从 Webhook 地址解析出 host / token
        self._host = ""
        self._token = ""
        self._parse_send_url()

        self._session: Optional[aiohttp.ClientSession] = None
        self._ws_task: Optional[asyncio.Task] = None
        self._stop_event = asyncio.Event()
        self._send_lock = asyncio.Lock()
        self._last_send_at = 0.0
        self._seen: Dict[str, float] = {}
        self._connected = False

    # ------------------------------------------------------------------
    # 配置解析
    # ------------------------------------------------------------------

    def _parse_send_url(self) -> None:
        """解析 sendMsgUrl，取出 WS 所需的 host 与 yzjtoken。"""
        if not self.send_msg_url:
            return
        try:
            parsed = urlparse(self.send_msg_url)
            token = (parse_qs(parsed.query).get("yzjtoken") or [""])[0].strip()
            if not token:
                logger.warning(
                    "yunzhijia: send_msg_url 缺少 yzjtoken，无法建立入站连接",
                )
                return
            if not parsed.hostname:
                logger.warning("yunzhijia: send_msg_url 缺少 host")
                return
            self._token = token
            self._host = parsed.hostname
        except Exception:
            logger.warning(
                "yunzhijia: send_msg_url 解析失败",
                exc_info=True,
            )

    @property
    def websocket_url(self) -> str:
        """由 sendMsgUrl 推导长连接地址。"""
        if not self._host or not self._token:
            return ""
        return (
            f"wss://{self._host}/xuntong/websocket"
            f"?yzjtoken={quote(self._token)}"
        )

    # ------------------------------------------------------------------
    # 装配
    # ------------------------------------------------------------------

    @classmethod
    def from_config(
        cls,
        process: ProcessHandler,
        config: Any,
        on_reply_sent: OnReplySent = None,
        display_config: ChannelDisplayConfig | None = None,
        no_text_debounce: bool = True,
        workspace_dir: Optional[Path] = None,
    ) -> "YunZhiJiaChannel":
        """插件频道的 config 是 SimpleNamespace，一律 getattr 兜底。"""
        return cls(
            process=process,
            enabled=bool(getattr(config, "enabled", False)),
            send_msg_url=getattr(config, "send_msg_url", "") or "",
            dm_scope=getattr(config, "dm_scope", "chat") or "chat",
            reply_with_quote=bool(
                getattr(config, "reply_with_quote", True),
            ),
            max_chars=getattr(config, "max_chars", _DEFAULT_MAX_CHARS)
            or _DEFAULT_MAX_CHARS,
            send_interval=(
                getattr(config, "send_interval", _DEFAULT_SEND_INTERVAL)
                or _DEFAULT_SEND_INTERVAL
            ),
            bot_prefix=getattr(config, "bot_prefix", "") or "",
            access_control_dm=bool(
                getattr(config, "access_control_dm", False),
            ),
            access_control_group=bool(
                getattr(config, "access_control_group", False),
            ),
            send_progress_notice=bool(
                getattr(config, "send_progress_notice", True),
            ),
            require_mention=bool(
                getattr(config, "require_mention", False),
            ),
            on_reply_sent=on_reply_sent,
            display_config=display_config
            or ChannelDisplayConfig.from_config(config),
            no_text_debounce=no_text_debounce,
            workspace_dir=workspace_dir,
        )

    # ------------------------------------------------------------------
    # 生命周期
    # ------------------------------------------------------------------

    async def start(self) -> None:
        if not self.enabled:
            logger.debug("yunzhijia channel disabled")
            return
        if not self.send_msg_url:
            logger.warning("yunzhijia: 未配置 send_msg_url，跳过启动")
            return

        self._session = aiohttp.ClientSession()
        self._stop_event = asyncio.Event()

        if not self.websocket_url:
            logger.warning(
                "yunzhijia: 无法推导 WS 地址，入站不可用（出站仍可工作）",
            )
            # 出站仍需要 session，这里不关闭
            return

        # 同一 token 只允许一条长连接，避免多智能体互相踢下线
        async with _TOKEN_LOCK:
            holder = _ACTIVE_TOKENS.get(self._token)
            if holder is not None and holder != self._owner_id:
                logger.error(
                    "yunzhijia: 该机器人 token 已被另一个智能体占用"
                    "（%s），本智能体只启用出站发送。"
                    "如需入站请只在一个智能体上启用云之家频道。",
                    holder,
                )
                # 仅入站不可用，保留 session 供出站发送
                return
            _ACTIVE_TOKENS[self._token] = self._owner_id

        self._ws_task = asyncio.create_task(self._ws_loop())
        logger.info("yunzhijia channel starting (websocket 长连接)")

    async def stop(self) -> None:
        self._stop_event.set()
        if self._ws_task is not None:
            self._ws_task.cancel()
            try:
                await self._ws_task
            except (asyncio.CancelledError, Exception):
                pass
            self._ws_task = None
        if self._session is not None:
            await self._session.close()
            self._session = None
        self._connected = False
        # 释放 token 占用，允许其他智能体或重启后接管
        if self._token:
            async with _TOKEN_LOCK:
                if _ACTIVE_TOKENS.get(self._token) == self._owner_id:
                    _ACTIVE_TOKENS.pop(self._token, None)
        logger.info("yunzhijia channel stopped")

    async def health_check(self) -> Dict[str, Any]:
        if not self.enabled:
            return {
                "channel": self.channel,
                "status": "disabled",
                "detail": "未启用",
            }
        return {
            "channel": self.channel,
            "status": "healthy" if self._connected else "unhealthy",
            "detail": (
                "WebSocket 已连接" if self._connected else "WebSocket 未连接"
            ),
            "websocket_url": self._masked_ws_url(),
        }

    def _masked_ws_url(self) -> str:
        if not self._host:
            return ""
        return f"wss://{self._host}/xuntong/websocket?yzjtoken=***"

    # ------------------------------------------------------------------
    # 入站：WebSocket 长连接
    # ------------------------------------------------------------------

    async def _ws_loop(self) -> None:
        """带指数退避的 WS 连接主循环。"""
        attempt = 0
        while not self._stop_event.is_set():
            try:
                await self._run_socket()
                attempt = 0
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                logger.warning(
                    "yunzhijia WS 断开: %s",
                    exc,
                    exc_info=True,
                )
            finally:
                self._connected = False

            if self._stop_event.is_set():
                return

            delay = _RECONNECT_DELAYS[min(attempt, len(_RECONNECT_DELAYS) - 1)]
            attempt += 1
            logger.info("yunzhijia WS %s 秒后重连", delay)
            try:
                await asyncio.wait_for(
                    self._stop_event.wait(),
                    timeout=delay,
                )
                return
            except asyncio.TimeoutError:
                continue

    async def _run_socket(self) -> None:
        url = self.websocket_url
        if not url:
            return
        # ping_interval/ping_timeout 走 WS 协议级心跳，服务端自动回 pong
        async with websockets.connect(
            url,
            open_timeout=15,
            ping_interval=30,
            ping_timeout=30,
            close_timeout=5,
        ) as ws:
            logger.info("yunzhijia WS 已连接")
            while not self._stop_event.is_set():
                try:
                    raw = await asyncio.wait_for(ws.recv(), timeout=120)
                except asyncio.TimeoutError:
                    # 长时间无帧：让协议级 ping 判定连接是否还活着
                    continue
                await self._handle_frame(ws, raw)

    async def _handle_frame(self, ws: Any, raw: Any) -> None:
        """分类处理入站帧：认证 / 业务消息 / 需 ack 的控制帧。"""
        if isinstance(raw, bytes):
            raw = raw.decode("utf-8", errors="replace")

        try:
            payload = json.loads(raw)
        except (ValueError, TypeError):
            logger.debug("yunzhijia 忽略非 JSON 帧: %.120s", raw)
            return

        if not isinstance(payload, dict):
            return

        cmd = str(payload.get("cmd") or "").lower()

        # 认证帧
        if cmd == "auth":
            if payload.get("success"):
                self._connected = True
                logger.info("yunzhijia WS 认证成功")
            else:
                logger.error(
                    "yunzhijia WS 认证失败: %s",
                    payload.get("error") or payload.get("errorCode"),
                )
                raise RuntimeError("yunzhijia auth failed")
            return

        # 需回执的控制帧
        needs_ack = payload.get("needAck")
        seq = payload.get("seq")
        if needs_ack and isinstance(seq, (int, float)):
            await ws.send(json.dumps({"cmd": "ack", "seq": seq}))

        # 业务消息帧
        if cmd == "directpush" or str(payload.get("type", "")).lower() == (
            "robotmessage"
        ):
            message = payload.get("msg")
            if isinstance(message, dict):
                self._deliver(message)
            return

        # 其余帧（心跳/系统通知等）忽略
        logger.debug("yunzhijia 忽略帧 cmd=%s", cmd)

    # ------------------------------------------------------------------
    # 入站消息 → 宿主 payload
    # ------------------------------------------------------------------

    def _dedupe(self, msg_id: str) -> bool:
        """返回 True 表示首次见到（应处理）。"""
        if not msg_id:
            return True
        now = time.time()
        expired = [
            key for key, expire_at in self._seen.items() if expire_at <= now
        ]
        for key in expired:
            self._seen.pop(key, None)
        if self._seen.get(msg_id, 0) > now:
            return False
        self._seen[msg_id] = now + _DEDUPE_TTL_SEC
        return True

    @staticmethod
    def _parse_msg_param(value: Any) -> Dict[str, Any]:
        """msgParam 可能是字符串形式的 JSON，需二次解析。"""
        if isinstance(value, dict):
            return value
        if isinstance(value, str) and value.strip():
            try:
                parsed = json.loads(value)
                return parsed if isinstance(parsed, dict) else {}
            except (ValueError, TypeError):
                return {}
        return {}

    def _deliver(self, message: Dict[str, Any]) -> None:
        """把云之家原始消息转成宿主认得的 native payload 并入队。"""
        msg_id = str(message.get("msgId") or "")
        if not self._dedupe(msg_id):
            logger.debug("yunzhijia 重复消息已丢弃: %s", msg_id)
            return

        content = str(message.get("content") or "").strip()
        if not content:
            return

        operator_openid = str(
            message.get("operatorOpenid") or message.get("operatorOid") or "",
        )
        if not operator_openid:
            logger.warning("yunzhijia 消息缺少 operatorOpenid，丢弃")
            return

        group_id = str(message.get("groupId") or "")
        # 个人机器人的私聊也带 groupType=3，靠 groupId 的 BOT- 前缀区分
        is_group = not group_id.startswith("BOT-")

        msg_param = self._parse_msg_param(message.get("msgParam"))
        native = {
            "channel_id": self.channel,
            "sender_id": operator_openid,
            "content_parts": [
                TextContent(type=ContentType.TEXT, text=content),
            ],
            "meta": {
                "group_id": group_id,
                "robot_id": str(message.get("robotId") or ""),
                "msg_id": msg_id,
                "operator_openid": operator_openid,
                "operator_name": str(message.get("operatorName") or ""),
                "is_group": is_group,
                "mentioned": True,  # 机器人只会收到 @ 它的消息
                "reply_msg_id": str(msg_param.get("replyMsgId") or ""),
                "reply_root_msg_id": str(
                    msg_param.get("replyRootMsgId") or "",
                ),
                "reply_summary": str(msg_param.get("replySummary") or ""),
                # 用户原消息正文，供出站引用回复的摘要使用
                "content": content,
                "timestamp": message.get("time") or 0,
            },
        }

        # 先回一条「处理中」，避免长任务期间用户以为机器人没反应。
        # 只在同一会话 20 秒内没发过时才发，避免连发打扰。
        self._maybe_send_notice(
            sender_openid=operator_openid,
            chat_key=group_id,
        )

        if self._enqueue is None:
            logger.warning(
                "yunzhijia 队列未就绪，消息丢弃（宿主尚未注入 enqueue）",
            )
            return
        self._enqueue(native)

    def _maybe_send_notice(self, *, sender_openid: str, chat_key: str) -> None:
        """异步发一条「处理中」提示（失败静默，不影响主流程）。"""
        if not self.send_progress_notice:
            return

        now = time.time()
        last = self._notice_at.get(chat_key, 0.0)
        if now - last < 20:
            return
        self._notice_at[chat_key] = now

        async def _send() -> None:
            try:
                await self._post_message(
                    "收到，正在处理中…",
                    operator_openid=sender_openid,
                )
            except Exception:
                logger.debug("yunzhijia 处理中提示发送失败", exc_info=True)

        try:
            asyncio.create_task(_send())
        except RuntimeError:
            # 无运行中的事件循环（极端情况），跳过提示
            pass

    # ------------------------------------------------------------------
    # native payload → AgentRequest
    # ------------------------------------------------------------------

    def resolve_session_id(
        self,
        sender_id: str,
        channel_meta: Optional[Dict[str, Any]] = None,
    ) -> str:
        """会话粒度：chat 按会话聚合，sender 按人隔离。"""
        meta = channel_meta or {}
        if self.dm_scope == "sender":
            return f"yunzhijia:{sender_id}"
        conversation = str(
            meta.get("group_id") or sender_id,
        )
        return f"yunzhijia:{conversation}"

    def build_agent_request_from_native(self, native_payload: Any) -> Any:
        payload = native_payload if isinstance(native_payload, dict) else {}
        sender_id = str(payload.get("sender_id") or "")
        meta = dict(payload.get("meta") or {})
        session_id = self.resolve_session_id(sender_id, meta)
        request = self.build_agent_request_from_user_content(
            channel_id=self.channel,
            sender_id=sender_id,
            session_id=session_id,
            content_parts=payload.get("content_parts") or [],
            channel_meta=meta,
        )
        request.channel_meta = meta
        return request

    def get_to_handle_from_request(self, request: Any) -> str:
        """出站寻址：优先群/会话 id，其次发送者。"""
        meta = getattr(request, "channel_meta", None) or {}
        return str(
            meta.get("group_id") or meta.get("operator_openid") or "",
        )

    # ------------------------------------------------------------------
    # 出站：sendMsgUrl
    # ------------------------------------------------------------------

    async def send(
        self,
        to_handle: str,
        text: str,
        meta: Optional[Dict[str, Any]] = None,
    ) -> None:
        """发送文本；超长自动分片，逐条串行以规避频控。"""
        if not self.enabled:
            return
        if not text:
            return
        if self._session is None:
            logger.warning("yunzhijia 尚未启动，无法发送")
            return

        meta = meta or {}
        chunks = self._split_text(text)
        for index, chunk in enumerate(chunks):
            first = index == 0
            quote = (
                meta.get("msg_id")
                if (first and self.reply_with_quote)
                else None
            )
            await self._post_message(
                chunk,
                reply_msg_id=quote,
                reply_summary=(
                    meta.get("content") or meta.get("reply_summary") or ""
                ),
                reply_person=meta.get("operator_name") or "",
                operator_openid=meta.get("operator_openid") or "",
            )

    def _split_text(self, text: str) -> list:
        """按上限分片，优先在换行处切，避免破坏语义。"""
        limit = max(200, self.max_chars)
        if len(text) <= limit:
            return [text]
        chunks = []
        remaining = text
        while remaining:
            if len(remaining) <= limit:
                chunks.append(remaining)
                break
            window = remaining[:limit]
            cut = window.rfind("\n")
            if cut < limit // 2:
                cut = limit
            chunks.append(remaining[:cut].rstrip())
            remaining = remaining[cut:].lstrip("\n")
        return [chunk for chunk in chunks if chunk]

    async def _post_message(
        self,
        text: str,
        *,
        reply_msg_id: Optional[str] = None,
        reply_summary: str = "",
        reply_person: str = "",
        operator_openid: str = "",
    ) -> bool:
        """POST 一条消息到 sendMsgUrl；返回是否成功。"""
        if self._session is None:
            return False

        payload: Dict[str, Any] = {"msgtype": 2, "content": text}
        if operator_openid:
            payload["notifyParams"] = [
                {"type": "openIds", "values": [operator_openid]},
            ]
        if reply_msg_id:
            payload["param"] = {
                "replyMsgId": reply_msg_id,
                "replyTitle": "",
                "isReference": True,
                "replySummary": reply_summary[:80],
                "replyPersonName": reply_person,
            }
            payload["paramType"] = 3

        async with self._send_lock:
            # 串行 + 最小间隔，避免触发平台频控
            wait = self.send_interval - (time.time() - self._last_send_at)
            if wait > 0:
                await asyncio.sleep(wait)
            try:
                async with self._session.post(
                    self.send_msg_url,
                    json=payload,
                    timeout=aiohttp.ClientTimeout(total=30),
                ) as resp:
                    body = await resp.text()
                    self._last_send_at = time.time()
                    if resp.status != 200:
                        logger.warning(
                            "yunzhijia 发送失败 HTTP %s: %.200s",
                            resp.status,
                            body,
                        )
                        return False
                    # HTTP 200 不代表成功，必须查响应体
                    try:
                        data = json.loads(body)
                    except (ValueError, TypeError):
                        return True
                    if not data.get("success", True):
                        code = data.get("errorCode")
                        err = data.get("error") or ""
                        logger.warning(
                            "yunzhijia 发送被拒 errorCode=%s error=%s",
                            code,
                            err,
                        )
                        return False
                    return True
            except Exception:
                self._last_send_at = time.time()
                logger.warning("yunzhijia 发送异常", exc_info=True)
                return False
