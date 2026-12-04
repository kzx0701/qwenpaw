# 云之家频道插件（QwenPaw）

金蝶云之家（YunZhiJia）个人 / 群对话机器人频道。
**WebSocket 长连接收消息，免公网 IP、免内网穿透。**

## 一、前置：创建对话机器人

只有「对话机器人」能收消息，纯 Webhook 群组机器人只能单向推送。

| 形态 | 收消息 | 创建门槛 |
|---|---|---|
| 群组机器人（Webhook） | ❌ 纯推送 | 群管理员 |
| **个人机器人** | ✅ WebSocket | 零门槛，浏览器登录即可 |
| 群对话机器人 | ✅ WebSocket | 群管理员，创建时需公网地址 |

**个人机器人创建入口**：<https://www.yunzhijia.com/home/?m=open&a=login&redirectUrl=%2Fim%2FpersonalRobotCreate>

登录后页面上会有一个只读的「**Webhook 地址**」，形如：

```
https://www.yunzhijia.com/gateway/robot/webhook/send?yzjtype=0&yzjtoken=xxxxxxxx
```

**整条复制**，这就是全部需要的凭据——里面的 `yzjtoken` 同时用于收消息和发消息。

> ⚠️ 该地址等同于机器人密码，泄露后任何人都能以你的机器人身份发消息。
> 一旦泄露，只能删除机器人重建（云之家不支持 token 轮换）。

## 二、安装

```bash
# 应用未启动时
qwenpaw plugin install plugins/channel/yunzhijia

# 应用已启动时（走 API 热装，无需重启）
qwenpaw plugin install plugins/channel/yunzhijia
```

安装后打开 **控制台 → 频道**，在「未激活」里找到「云之家」，点击配置。

## 三、界面引导

在「机器人 Webhook 地址」输入框下方直接提供快捷操作条：

| 按钮 | 作用 |
|---|---|
| **前往云之家获取 Webhook 地址** | 直接跳转云之家登录并进入个人机器人创建页 |
| **测试连接** | 校验地址格式 + 真发一条测试消息验证 token |

另外 Webhook 输入框**失焦即校验**：粘错地址会立刻提示
（缺 `yzjtoken`、路径不对、协议不是 http(s) 等），不用等保存后
频道启动失败才发现。

对应后端接口（插件自带）：

| 接口 | 用途 |
|---|---|
| `POST /api/yunzhijia/validate` | 只校验地址格式，不发消息 |
| `POST /api/yunzhijia/probe` | 校验 + 实发测试消息 |

## 四、配置

| 字段 | 必填 | 说明 |
|---|---|---|
| 机器人 Webhook 地址 | ✅ | 粘贴上面那条完整地址 |
| 会话粒度 | ❌ | `chat` 每个会话一个上下文（默认）；`sender` 每人独立 |
| 引用回复 | ❌ | 默认开，回复会引用原消息 |
| 单条消息上限 | ❌ | 默认 4000 字，超出自动分片 |
| 发送间隔 | ❌ | 默认 1.2 秒，规避平台频控 |
| 私聊 / 群聊访问控制 | ❌ | 复用宿主白名单机制 |
| 显示思考过程 | ❌ | 默认关。开启会把思考碎片发成多条气泡 |
| 显示工具调用 | ❌ | 默认关。开启后每次工具调用发一条消息 |
| 显示工具结果 | ❌ | 默认关。开启会发送大段原始输出 |
| 处理中提示 | ✅ | 默认开。先回「收到，正在处理中…」，20 秒内不重复 |

> **输出控制很重要**：云之家是「一条消息一个气泡」的展示形态，
> 前三个开关打开会严重刷屏。默认全关，只回最终答案。

> **升级提醒**：如果从旧版本升级，`agent.json` 里可能还存着
> `show_*` 的旧值（`true`），会覆盖插件的默认值。装完新包请到
> 配置面板确认这三个开关是关闭状态。

填完启用，然后在云之家给小Q发消息即可。

## 五、协议要点（实测确认）

以下内容与官方文档有出入处以实测为准。

### 4.1 凭据

单个 `yzjtoken` 完成全部鉴权：

- 出站：`POST sendMsgUrl`，token 在 query 里；
- 入站：`wss://<host>/xuntong/websocket?yzjtoken=<token>`。

### 4.2 入站报文

```json
{
  "cmd": "directPush",
  "type": "robotMessage",
  "msg": {
    "content": "你好",
    "msgId": "6affa853e4b02a105b572845",
    "robotId": "BOT-6affa5cbe4b0cb3584f7d5cd",
    "operatorOpenid": "68e9aac2e4b0ca57475a5387",
    "operatorName": "寇子轩",
    "groupId": "BOT-xxx-BOT-yyy",
    "groupType": 3,
    "msgType": 2,
    "time": 1795139668527,
    "msgParam": "{\"notifyType\":1}"
  }
}
```

两个坑：

1. **`msgParam` 是字符串形式的 JSON**，需要二次 `json.loads`；
2. **个人机器人的私聊也带 `groupType=3`**，不能用它判断群聊/私聊。
   本实现改用 `groupId` 是否以 `BOT-` 开头来判断（`BOT-` 前缀 = 机器人私聊通道）。

连接建立后首帧固定为 `{"success":true,"cmd":"auth"}`。

### 4.3 出站

```json
{
  "msgtype": 2,
  "content": "回复内容",
  "notifyParams": [{"type": "openIds", "values": ["<operatorOpenid>"]}],
  "param": {
    "replyMsgId": "<msgId>",
    "isReference": true,
    "replySummary": "原文摘要",
    "replyPersonName": "寇子轩"
  },
  "paramType": 3
}
```

响应体：

```json
{"success": true, "errorCode": 0,
 "data": {"groupId": "...", "msgId": "BOT-...", "sendTime": "..."}}
```

**出站响应直接返回 `msgId`**，无需回捞历史。

### 4.4 必须注意的限制

| 限制 | 说明 |
|---|---|
| **HTTP 200 ≠ 成功** | 超长会返回 HTTP 200 + `errorCode: 1401002`，必须查响应体 |
| 单条上限 | 约 5000 字，本实现默认 4000 字分片 |
| 频控 | 群机器人约 30 条/分钟，本实现串行 + 1.2s 间隔 |
| **同 token 单连接** | 云之家只向一个 WS 连接推送；重复连接会导致收不到消息 |
| msgId 去重 | 双入口时同一条会到两次，本实现 10 分钟 TTL 去重 |

最后一条是实测踩到的坑：调试期间同时开了多个监听进程，都认证成功但都收不到消息，
只有独占连接的那个能收到。

## 六、实现说明

| 能力 | 实现方式 |
|---|---|
| 入站 | `websockets` 长连接 + 30s 协议级心跳 + 指数退避重连（1/2/5/10/30/60s） |
| 出站 | `aiohttp` POST，`asyncio.Lock` 串行 + 最小间隔 |
| 分片 | 优先在换行处切，避免破坏语义 |
| 去重 | `msgId` + 10 分钟 TTL |
| 会话 | `chat` 模式按 `groupId` 聚合，`sender` 模式按 `openId` 隔离 |
| 健康检查 | 返回 WS 连接状态（token 已脱敏） |

依赖 `websockets>=12.0` 和 `aiohttp>=3.8.0`，QwenPaw 环境已自带。

## 七、跨机器部署

图标与界面增强都在插件内，但有两点与「部署在哪台机器」相关：

| 项 | 机制 | 跨机器是否可用 |
|---|---|---|
| 频道图标 | 后端注册时用监听地址拼 URL，前端插件把 host 就地改写为当前 `location.origin` | ✅ 自动纠正 |
| 测试连接接口 | 前端用宿主 `getApiUrl()` 拼相对路径 | ✅ 同源 |
| 语言包注入 | 前端从 `<script type="module" src>` 读主 bundle | ✅ 不依赖地址 |

原理：图标的实际请求方是**浏览器**，不是服务端。所以 `ui/index.js`
会定位 `img[alt="yunzhijia"]`，把指向插件资源的绝对地址改写成当前
页面 origin，保证任何机器访问都能加载。

## 八、故障排查

| 现象 | 排查 |
|---|---|
| 健康检查显示「WebSocket 未连接」 | 检查 Webhook 地址是否完整（含 `yzjtoken`） |
| 连上了但收不到消息 | **确认没有其他程序占用同一 token**（含调试脚本） |
| 认证失败 `error.user.openToken.expire` | token 过期或错误，重新复制 Webhook 地址 |
| 发送失败 `1401002` | 消息超长，调小「单条消息上限」 |
| 完全没有响应 | 在云之家给小Q发消息；机器人只收 @ 它的消息 |

## 九、已知限制

- **仅支持文本**：云之家机器人协议对图片/文件支持有限，富内容降级为文字；
- **不支持流式**：平台无流式接口，回复一次性发出；
- **不支持卡片**：交互卡片需开放平台应用身份（企业级授权），个人机器人不可用；
- 长任务建议在回复里说明进度，而非依赖编辑/更新消息（协议不支持）。
