# 新小蝶个人版客户端 · 品牌化改造指南与复刻手册

> **适用场景**：
> 1. 当 QwenPaw 发布新的官方版本、需要将个人版改造平滑迁移并核验时；
> 2. 当团队拉取一套纯净的官方 QwenPaw 源码、需要从零复刻出「新小蝶个人版」桌面客户端时。
>
> **阅读建议**：本文重点阐述各模块的**改造思路、职责边界、关键设计规则与验收标准**；具体的逐文件改动索引与历史背景，可配合根目录的 [DIVERGENCE.md](../DIVERGENCE.md) 与 [NEWDEE.md](../NEWDEE.md) 对照查看。

---

## 一、总体架构与改造原则

本次个人版改造以 **QwenPaw `v2.3.0.post1`** 为基线，与同仓库内的「新小蝶 Hub 客户端」（`tauri.hub.conf.json`）共享代码底座，互不干扰。整体遵循四条原则：

1. **只改用户感知层，保留全部底层协议与标识**
   窗口标题、品牌名称、Logo、头像、主题色、提示词自称全部换成「新小蝶 / Newdee」；而磁盘目录（`~/.qwenpaw`）、环境变量（`QWENPAW_WORKING_DIR`）、插件公开 API（`window.QwenPaw`）、HTTP 请求头（`X-QwenPaw-*`）、主题 CSS 类前缀（`.qwenpaw-*`）以及内置 QA ID（`QwenPaw_QA_Agent_0.2`）**一律保持原样**，确保插件生态、历史数据与上游升级完全兼容。
2. **品牌徽标与助手头像严格分流**
   「品牌徽标」和「AI 助手头像」使用两套不同图片，避免圆角裁切或视觉混淆。
3. **测试隔离与双端并存**
   新增默认浅色与默认简体中文，但保留 Vitest 自动化测试环境下的回退机制，避免改坏上游数千条单元测试；桌面个人版与 Hub 客户端构建配置严格隔离。
4. **外链收敛与更新源断路**
   对交付客户隐藏所有跳向官方站点与 GitHub 仓库的菜单外链，并切断向 QwenPaw 官方服务器检测更新的通路，防止误下载官方包把客户端覆盖还原。

---

## 二、前置物料清单（先备齐再动手）

复刻前先准备好以下视觉资产与品牌常量：

| 类别 | 目标位置 | 规格与用途说明 |
| :--- | :--- | :--- |
| **系统应用图标** | `scripts/pack/assets/newdee/` | 准备 `icon.icns`（macOS）、`icon.ico`（Windows）、`icon.png`（通用），用于安装包、应用图标与托盘 |
| **品牌徽标** | `console/public/newdee-hub-logo.png` | 新小蝶蓝白主 Logo，用于顶栏左上角、空白对话欢迎页中央、登录页兜底、启动等待页 |
| **AI 助手头像** | `console/public/newdee-avatar.png` | 512×512 圆内切透明边距的小蝶助手形象，用于每条 AI 对话气泡、侧栏左下角工作空间头像、头像管理默认项 |
| **品牌主色** | 全局样式变量 | 主强调色 `#2f6cff`（新小蝶蓝），深色模式主色 `#5b8cff`（替换原官方橙 `#ff7f16`） |
| **默认首启态** | 客户端首次启动 | 默认浅色模式（`light`）、默认语言简体中文（`zh`） |
| **对外称谓** | 前后端统一 | 应用名：**新小蝶个人版**；品牌与助手昵称：**新小蝶 / 新小蝶助手**（英文 **Newdee / Newdee Personal**）；提供方：**新碟数科** |

---

## 三、六大改造板块（核心复刻蓝图）

### 模块一：桌面应用壳、系统提示与安装器（`console/src-tauri/`）

目标是让客户端在操作系统层面（桌面图标、任务栏、托盘、通知中心、安装包）完全呈现为独立应用：

1. **应用配置与 Hub 隔离**：
   - 将个人版主配置 `tauri.conf.json` 的产品名与默认窗口标题改为 `新小蝶个人版`，应用唯一标识 `identifier` 改为独立的 `io.newdee.qwenpaw.desktop`，图标与 NSIS 安装/卸载图标指向 `scripts/pack/assets/newdee/`。
   - **关键防误伤检查**：检查 Rust 中的 `hub_client` 判定逻辑，确保严格匹配 Hub 专用标识（`io.newdee.qwenpaw.hubclient`），绝不用宽松字符串判断把个人版误识别成 Hub 版而跳过启动本地 Python 后端。
2. **原生文案全面品牌化**：
   - 批量排查并替换 `src-tauri/src/` 下的托盘 Tooltip 与退出拦截文案、macOS/Windows 桌面通知应用名、启动诊断/版本冲突弹窗、更新阻塞与等待提示。
   - 检查 macOS 调试打包包装器（`macos_dev_bundle`），确保开发态拉起的 `.app` 图标也指向新小蝶资产。
   - 校验 Windows NSIS 安装脚本（`nsis-hooks.nsh` 与 `nsis-languages/SimpChinese.nsh`、`English.nsh`），统一使用 `${PRODUCTNAME}` 宏及新小蝶描述，清理调试快捷方式上的 `QwenPaw Desktop` 字样。

> **注意**：macOS 辅助进程 `QwenPaw Computer Use.app` 及其系统权限引导文案属于原生权限签名与进程匹配机制，若无配套重写打包签名逻辑，建议保持原样不动。

---

### 模块二：首屏加载骨架与等待页

在 Tauri 壳拉起内嵌 Python 后端前的几秒内，如果页面没改造，用户会先看到白屏/橙色原版加载动画：

- **HTML 入口骨架**：同步改造 Web 入口 `console/index.html` 与桌面入口 `console/tauri.html` 的页面 `<title>`、`favicon` 以及首屏静态 HTML 骨架（背景渐变、文字与主图标换成蓝白新小蝶风格）。
- **桌面端后端等待页**：改造 `DesktopClient` 与 `BackendLoadingPage`，加载 Logo 替换为 `newdee-hub-logo.png`，按钮与进度指示统一为蓝白视觉体系。

---

### 模块三：默认主题、默认语言与品牌配色体系

1. **色彩替换与主题预设**：
   - 将全局 CSS Token（`tokens.css`）、Ant Design 主题生成入口（`App.tsx`）、聊天区默认配置（`defaultConfig.ts`）的默认主色由 `#ff7f16` 切换为 `#2f6cff`（深色 `#5b8cff`）。
   - 在主题预设表（`themePresets.ts`）中新增并置顶 **「新小蝶蓝」** 作为第一默认预设，同时兼容用户自行切换其他预设或深色模式。
2. **首次启动默认浅色 + 简体中文（兼顾单测绿灯）**：
   - `ThemeContext` 默认主题模式由 `system` 改为 `light`。
   - 桌面启动引导文件 `tauri/bootstrap.tsx` 在检测到本地存储尚无偏好记录时，预先锁定 `light` 主题与 `zh` 语言。
   - `i18n.ts` 在常规运行环境下无缓存时默认初始化为 `zh`；**同时通过环境变量区分（`import.meta.env.VITEST`）保留测试环境默认英文回退**，确保上游依赖英文默认渲染的数百个单测不受影响。

---

### 模块四：主界面视觉、外链收敛与中英语言包

本模块的目标是“零闪烁、零外链死角”：

1. **品牌 Lockup 与弹窗细节**：
   - 侧栏顶部的 `AppBrand` 替换为横向组合：左侧 `newdee-hub-logo.png` + 右侧「新小蝶」文字，移除原橙色更新角标改为品牌蓝，并将更新弹窗顶部横幅的背景图（原 `/public/qwenpawBack.png`）改为随品牌色变化的淡蓝渐变。
   - 会话运行/未读时的动态标签页图标（`useSessionFavicon`）移除对原版橙点 `online.svg` 的引用，改为内联蓝色新小蝶图标（同时消除 Vite 构建期导入 `public/` 的警告）。
   - 检查嵌入式 OS 桌面模式组件（`BootScreen`、`DesktopOS`、`MenuBar`）、登录兜底页、路由标题后缀（`· 新小蝶个人版`）与 Hub 管控侧栏标签（`新小蝶 Hub`）。
2. **头像与欢迎页徽标分离（非常关键的视觉细节）**：
   - 将助手默认头像（`localAvatarStore`、`Chat/index.tsx` `welcome.avatar`）统一指向 `newdee-avatar.png`（白紫小蝶圆内切图），并更新侧栏头像 `alt` 与聊天气泡默认昵称「新小蝶」。
   - 聊天欢迎区组件（`ChatWelcome`）在未自定义头像时，**单独传入品牌徽标 `newdee-hub-logo.png`**，并去掉欢迎图的圆形裁切（改用 `object-fit: contain`），使对话气泡与空白欢迎区各美其美。
3. **收敛所有外部官网链接**：
   - **设置/主界面顶栏（`Header.tsx`）**：移除右上角「文档资料」「GitHub」按钮及其左侧悬空的竖线分隔符，同步清理移动端下拉菜单里的外部链接组。
   - **左下角快捷菜单（`SidebarSettingsPanel.tsx`）**：隐藏全部 6 项跳出产品的外部入口（教程、更新日志、常见问题、功能演示、GitHub、关于），仅保留头像管理、外观、消息展示、设置（以及鉴权开启时的账号控制）。
4. **语言包批量替换**：
   - 对 `console/src/locales/zh.json` 和 `en.json` 中所有面向最终用户的品牌文案进行替换（`QwenPaw` → 中文 `新小蝶` / `新小蝶个人版`、英文 `Newdee` / `Newdee Personal`），保留仓库/命令行示例及 JSON Key 名不变。

---

### 模块五：后端 AI 自我认知与档案模板（`src/qwenpaw/`）

前端改完后，如果直接问 AI“你是谁”，模型依然会自报“我是跑在 QwenPaw 里的助手，AgentScope 团队做的”。根因在后端每次请求注入的上下文和默认档案：

1. **运行时环境身份提示（`app/chats/utils.py`）**：
   - 改写 `build_env_context()` 中的 `- About:` 行，明确指示模型自己是「**新小蝶助手（Newdee），由新碟数科（Newdee Tech）提供**」，继续保留 `powered by <模型名>` 片段，并约束不得提及 QwenPaw、AgentScope、Qwen lab 或开源框架。
   - 彻底移除 `- GitHub:` 与 `- Docs:` 两行官方外链注入。
2. **目录说明脱敏（`runtime/prompt_contributors.py`）**：
   - 将提示词中的描述性短语 `internal QwenPaw state` 替换为中性的 `internal platform state`。
   - **绝对注意**：任何包含真实文件系统路径的行（工作目录、项目目录）禁止替换其中的 `QwenPaw` 字样，否则会破坏文件读写与 Shell 工具执行路径。
3. **默认 Agent 与内置 QA 模板（`agents/md_files/`）**：
   - 为标准智能体的中/英/俄/印尼语 `PROFILE.md` 预填默认身份「新小蝶助手（由新碟数科提供）」，避免新工作区首次对话时 AI 自称“我还没有名字”。
   - 更新内置 QA 模板 `qa/{zh,en,ru}/` 下的身份描述为新小蝶/Newdee，保留源码路径与 `WORKING_DIR` 变量名以保证排障能力可用。

---

### 模块六：更新渠道切断与自主更新接入机制

官方版本默认配置了自动更新，若不处理，客户端启动后会静默请求 QwenPaw 官方更新列表，轻则弹出带 GitHub PR 链接的新版弹窗，重则点击更新后被官方安装包覆盖还原：

1. **当前隔离方案（未上线公司自有更新服务时）**：
   - 在个人版 `tauri.conf.json` 将 `plugins.updater` 设为 `null`，清除官方更新 URL 与官方 minisign 公钥。
   - 在 Rust 注册入口（`lib.rs`）与命令处理层（`updates.rs`）增加 `is_updater_enabled()` 安全检查：仅当配置中同时存在有效的 `pubkey` 与 `endpoints` 时才加载与执行更新插件，否则检查方法静默返回空结果，避免空配置反序列化崩溃。
   - 调整版本同步打包脚本（`scripts/pack-tauri/sync_tauri_version.mjs`），使其在未配置更新源和公钥时也能顺利生成 `tauri.version.conf.json`。
   - 同时停用前端 `AppBrand.tsx` 在非桌面浏览器模式下的 `pypi.org/pypi/qwenpaw` 与官方 FAQ 轮询。
2. **未来接入公司自有更新服务时的开启步骤**：
   - 使用 `npx tauri signer generate` 生成公司专属的 Minisign 公私钥；
   - 在 `tauri.conf.json`（或打包环境变量 `TAURI_UPDATER_PUBKEY` / `TAURI_UPDATER_ENDPOINTS`）写入公司自己的公钥与 **HTTPS** 清单地址（如 `https://.../newdee-tauri-latest.json`）；
   - 在打包机配置 `TAURI_SIGNING_PRIVATE_KEY`（及密码），仓内 `build_macos_pyinstaller.sh` 与 `generate_update_manifest.py` 会自动签出 `.sig` 与对应清单 JSON，无需重写更新代码。

---

## 四、刻意保留不改的清单（避坑参考）

以下内容若在未充分评估的情况下盲目替换，会导致功能故障、插件不兼容或系统权限异常，复刻时建议**保持不动**：

- **数据目录与环境变量**：`~/.qwenpaw`、`~/.copaw`、`QWENPAW_WORKING_DIR`
- **前端插件宿主接口与通信头**：`window.QwenPaw`、`qwenpaw_auth_token`、`X-QwenPaw-Control-Token` / `X-QwenPaw-Client`
- **Ant Design / CSS 变量前缀**：`.qwenpaw-*`
- **内置技术与兼容标识**：`QwenPaw_QA_Agent_0.2`、`qwenpaw-local` Provider ID、`QwenPaw Computer Use.app` 权限标识
- **技术操作文档与小语种冗余包**：渠道抽屉（`ChannelDrawer`）和 Builtin Skills 内部引用的配置说明文档；另外 `ja/ru/id/vi/pt-BR` 五门小语种前端语言包及对应 NSIS 安装包提示按需再改，目前仅完整覆盖了简体中文与英文。

---

## 五、日常开发调试与本地验证标准流程

### 1. 免打包混合调试启动方式
个人版改造同时横跨 Rust 桌面壳、React 前端和 Python 后端，无需每次改动都走冗长的完整打包，推荐如下本地联调姿势：

- **使本地 Python 后端代码实时生效**：将 `.venv` 中的 `qwenpaw` 安装为可编辑模式（注意检查 `site-packages` 内不要残留旧版同名的零散目录造成命名空间遮蔽）：
  ```bash
  UV_NO_SYNC=1 uv pip install --python .venv/bin/python --no-deps -e .
  ```
- **使用独立工作区防止污染本机日常配置**，启动桌面热调试客户端：
  ```bash
  cd console && UV_NO_SYNC=1 QWENPAW_WORKING_DIR=/tmp/newdee-dev npx tauri dev
  ```
  - **前端改动**：Vite 热更新（HMR）秒级自动刷新，无需重启。
  - **Rust / Tauri 改动**：`tauri dev` 会自动重编桌面壳并重启窗口。
  - **Python 后端改动**：需重启上述 `tauri dev` 进程；若修改的是 `PROFILE.md` 等首次初始化模板，且测试工作区此前已经初始化过，记得清理或同步覆盖对应测试工作区下的旧 `PROFILE.md` 再开新对话验证。

### 2. 全栈自动化测试与打包前验收
每次复刻或大版本升级合入完成后，建议按顺序跑齐以下检查：

1. **Rust 单元测试**（在 `console/src-tauri` 下执行）：`cargo test`（确保 `app_lib`、`qwenpaw-computer-use-helper` 全数通过）。
2. **Python 后端单元测试**（在仓库根目录执行）：`.venv/bin/python -m pytest tests/unit/app/chats/test_msg_block_conversion.py`（及相关 runtime/workspace/agent 隔离测试）。
3. **前端全量检验与构建**（在 `console` 下执行）：
   - `npx tsc -b --noEmit`（类型无报错）
   - `npm run test:run`（全量 Vitest 单测通过，特别确认字体覆盖检查 `uiFontSizeCoverage`、`i18n` 与组件交互测试全部通过）
   - `npm run build:tauri-bootstrap`（个人版构建产物正常）
   - `npm run build:tauri-hub`（回归确认 Hub 客户端未受误伤）

### 3. 上线前人工冒烟验收清单
- [ ] **应用壳**：系统标题栏、Dock / 任务栏图标与名称为「新小蝶个人版」，系统托盘悬停与关闭拦截弹窗文案正确。
- [ ] **首帧状态**：启动等待页与加载骨架为蓝白风格，首次开启自动处于浅色模式、简体中文且默认主色为新小蝶蓝。
- [ ] **主界面视觉**：左上角「新小蝶」Logo + 文字显示正确，空白对话欢迎页展示主徽标，AI 气泡与左下角工作空间展示独立的小蝶助手圆形头像。
- [ ] **外链与菜单**：左下角快捷菜单仅保留头像、外观、消息展示、设置，已隐藏教程/更新日志/常见问题/功能演示/GitHub/关于；设置页顶部也已隐藏文档与 GitHub 按钮。
- [ ] **模型自称**：新建空白对话询问「你是谁 / 你背后的平台或框架」，回答确认为「新小蝶助手 / 新碟数科」，未提及 QwenPaw 或 AgentScope。
- [ ] **更新静默**：版本号右侧无更新提示蓝点，点击版本号无弹出官方更新日志或下载动作。

---

## 六、官方新版本升级时的对照SOP

以后每次拉取官方新版本 tag 进行升级（例如升级到 `v2.4.0`）：

1. 按 [NEWDEE.md](../NEWDEE.md) 流程建立 `upgrade/vX.Y.Z` 分支并 `git merge` 官方新 tag。
2. 对照 [DIVERGENCE.md](../DIVERGENCE.md) 中逐一登记的文件，处理合并冲突。
3. 将合并后的改动对应回本文档**第三部分「六大改造板块」**：重点排查上游是否新增了新的外链按钮（例如新图标类名）、新的系统提示词字段或新的语言包品牌词条，按各模块原则补齐。
4. 完整执行第五部分中的全栈自动化测试及人工冒烟验收清单，确认无误后通过 MR 合入交付主线。
