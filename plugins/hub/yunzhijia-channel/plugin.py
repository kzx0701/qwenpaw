# -*- coding: utf-8 -*-
"""云之家频道插件入口。

配置极简：粘贴机器人详情页的「Webhook 地址」即可，因为
`yzjtoken` 同时是出站发消息和入站 WS 长连接的凭据。
"""

import logging

from qwenpaw.plugins.api import PluginApi

logger = logging.getLogger(__name__)


class YunZhiJiaChannelPlugin:
    """云之家频道插件。"""

    # 图标相对插件根目录的路径
    _ICON_REL_PATH = "assets/icon.png"

    def _icon_url(self) -> str:
        """拼出图标地址，保留插件自有图标而非回退字母头像。

        前端 ``ChannelIcon`` 只接受 ``http(s)://`` 开头的绝对 URL
        （相对路径会被丢弃），所以这里给出一个完整 URL。

        注意：此处的 host 只是「占位」——真正请求图标的发起方是
        **浏览器**，而注册发生在无请求上下文的后端。所以跨机器访问时
        这个 host 会不准。前端插件 ``ui/index.js`` 会把 host 就地纠正为
        当前 ``location.origin``（同源请求，天然正确），这里只需保证
        格式合法即可。
        """
        rel = (
            f"/api/frontend_plugin/yunzhijia-channel/files/"
            f"{self._ICON_REL_PATH}"
        )
        try:
            from qwenpaw.config.utils import read_last_api

            last = read_last_api()
            if last:
                host, port = last
                if host == "0.0.0.0":
                    host = "127.0.0.1"
                return f"http://{host}:{port}{rel}"
        except Exception:
            pass
        return ""

    def register(self, api: PluginApi):
        from .channel import YunZhiJiaChannel

        api.register_channel(
            channel_class=YunZhiJiaChannel,
            label="云之家",
            description="",
            # 图标随插件分发，由宿主免鉴权静态路由下发：
            # /api/frontend_plugin/<plugin_id>/files/assets/icon.png
            icon=self._icon_url(),
            doc_url={
                "zh": "https://www.yunzhijia.com/opendocs/",
                "en": "https://www.yunzhijia.com/opendocs/",
            },
            config_fields=[
                {
                    "name": "send_msg_url",
                    "label": {
                        "zh-CN": "机器人 Webhook 地址",
                        "en-US": "Robot Webhook URL",
                    },
                    "type": "password",
                    "required": True,
                    "placeholder": (
                        "https://www.yunzhijia.com/gateway/robot/"
                        "webhook/send?yzjtype=0&yzjtoken=..."
                    ),
                    "help": {
                        "zh-CN": (
                            "云之家 → 个人机器人页面的「Webhook 地址（只读）」"
                            "整条复制粘贴。该地址里的 yzjtoken 同时用于"
                            "收消息和发消息，请勿泄露。"
                        ),
                        "en-US": (
                            "Copy the full read-only Webhook URL from the "
                            "YunZhiJia personal robot page. Its yzjtoken "
                            "authenticates both inbound and outbound."
                        ),
                    },
                },
                {
                    "name": "dm_scope",
                    "label": {
                        "zh-CN": "会话粒度",
                        "en-US": "Session Scope",
                    },
                    "type": "select",
                    "required": False,
                    "default": "chat",
                    "options": ["chat", "sender"],
                    "help": {
                        "zh-CN": (
                            "chat：每个机器人会话共用一个上下文（默认）。"
                            "sender：每位成员各自独立上下文。"
                        ),
                        "en-US": (
                            "chat: one shared context per robot conversation. "
                            "sender: each member gets an independent context."
                        ),
                    },
                },
                {
                    "name": "reply_with_quote",
                    "label": {
                        "zh-CN": "引用回复",
                        "en-US": "Quote on Reply",
                    },
                    "type": "switch",
                    "required": False,
                    "default": True,
                    "help": {
                        "zh-CN": "开启后回复会引用用户原消息，上下文更清晰",
                        "en-US": "Quote the user message in each reply",
                    },
                },
                {
                    "name": "max_chars",
                    "label": {
                        "zh-CN": "单条消息上限（字）",
                        "en-US": "Max Chars per Message",
                    },
                    "type": "number",
                    "required": False,
                    "default": 4000,
                    "help": {
                        "zh-CN": (
                            "超过则自动分片发送。云之家实测上限约 5000 字，"
                            "超出会返回 errorCode 1401002。"
                        ),
                        "en-US": (
                            "Longer replies are split into chunks. The "
                            "platform limit is about 5000 characters."
                        ),
                    },
                },
                {
                    "name": "send_interval",
                    "label": {
                        "zh-CN": "发送间隔（秒）",
                        "en-US": "Send Interval (s)",
                    },
                    "type": "number",
                    "required": False,
                    "default": 1.2,
                    "help": {
                        "zh-CN": (
                            "逐条串行发送的最小间隔，避免触发平台频控"
                            "（群机器人约 30 条/分钟）。"
                        ),
                        "en-US": (
                            "Minimum gap between consecutive sends to stay "
                            "under the platform rate limit."
                        ),
                    },
                },
                {
                    "name": "access_control_dm",
                    "label": {
                        "zh-CN": "私聊访问控制",
                        "en-US": "DM Access Control",
                    },
                    "type": "switch",
                    "required": False,
                    "default": False,
                    "help": {
                        "zh-CN": "开启后仅白名单成员可对话",
                        "en-US": "Only allowlisted members may interact",
                    },
                },
                {
                    "name": "access_control_group",
                    "label": {
                        "zh-CN": "群聊访问控制",
                        "en-US": "Group Access Control",
                    },
                    "type": "switch",
                    "required": False,
                    "default": False,
                    "help": {
                        "zh-CN": "开启后仅白名单成员可在群里对话",
                        "en-US": (
                            "Only allowlisted members may interact "
                            "in groups"
                        ),
                    },
                },
                # ── 输出内容控制 ──
                # 云之家是「一条消息一个气泡」的展示形态，中间过程
                # 会直接刷屏。这三个开关决定渲染器是否把这些内容
                # 发给用户，默认全部关闭，即只回最终答案。
                {
                    "name": "show_thinking",
                    "label": {
                        "zh-CN": "显示思考过程",
                        "en-US": "Show Thinking",
                    },
                    "type": "switch",
                    "required": False,
                    "default": False,
                    "help": {
                        "zh-CN": (
                            "开启后会把模型的思考过程也发到对话里。"
                            "云之家一条消息一个气泡，建议关闭。"
                        ),
                        "en-US": (
                            "Also send model reasoning as messages. "
                            "Not recommended: each message becomes a "
                            "separate chat bubble."
                        ),
                    },
                },
                {
                    "name": "show_tool_calls",
                    "label": {
                        "zh-CN": "显示工具调用",
                        "en-US": "Show Tool Calls",
                    },
                    "type": "switch",
                    "required": False,
                    "default": False,
                    "help": {
                        "zh-CN": (
                            "开启后每调用一次工具就发一条消息，"
                            "容易刷屏，建议关闭。"
                        ),
                        "en-US": (
                            "Send a message for every tool call. "
                            "Can flood the chat; keep off."
                        ),
                    },
                },
                {
                    "name": "show_tool_results",
                    "label": {
                        "zh-CN": "显示工具结果",
                        "en-US": "Show Tool Results",
                    },
                    "type": "switch",
                    "required": False,
                    "default": False,
                    "help": {
                        "zh-CN": "开启后会把工具返回的原始内容也发出来",
                        "en-US": "Also send raw tool output to the chat",
                    },
                },
                {
                    "name": "send_progress_notice",
                    "label": {
                        "zh-CN": "处理中提示",
                        "en-US": "Processing Notice",
                    },
                    "type": "switch",
                    "required": False,
                    "default": True,
                    "help": {
                        "zh-CN": (
                            "收到消息后先回一条「处理中」，避免用户以为"
                            "机器人没反应。长任务建议开启。"
                        ),
                        "en-US": (
                            "Acknowledge receipt with a short notice so the "
                            "user knows the bot is working."
                        ),
                    },
                },
            ],
        )
        # 配置面板的「测试连接」接口：/api/yunzhijia/probe
        self._register_probe_routes(api)
        logger.info("✓ 云之家频道已注册")

    def _register_probe_routes(self, api: PluginApi) -> None:
        """挂载地址校验与连通性测试接口（失败不影响频道本身）。"""
        try:
            from .probe import router as probe_router

            api.register_http_router(
                probe_router,
                prefix="/yunzhijia",
                tags=["yunzhijia"],
            )
        except Exception as exc:
            # 独立进程/测试环境可能未挂 FastAPI app，属预期情况：
            # 频道收发正常，仅配置面板的「测试连接」不可用。
            logger.info(
                "云之家测试接口未注册（%s），频道收发不受影响",
                type(exc).__name__,
            )


# 宿主按模块级 plugin 变量取插件实例
plugin = YunZhiJiaChannelPlugin()
