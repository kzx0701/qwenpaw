# DIVERGENCE · Newdee 对上游源码的改动台账

> 纪律：凡是**修改了上游（官方）源码文件**，必须在此登记一行。
> 用途：升级 merge 前它是冲突预案，升级后用于核验每处改动是否仍完好。
> 纯新增文件（`branding/`、自有插件、本指南等）不需要登记；未列出的上游文件应保持与上游一致。

| 上游文件 | 改动内容 / 原因 | 标记 | 负责人 | 日期 |
|---|---|---|---|---|
| （示例）console/src/layouts/MainLayout.tsx | 顶栏加入 Newdee 品牌入口 | `[NEWDEE]` | @xxx | 2026-09-30 |
| console/package.json | 新增 Hub 客户端构建与打包脚本（`build:tauri-hub`、`bundle:tauri-hub*`） | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src-tauri/build.rs | 监听 `../dist-tauri-hub` 目录变更触发重编 | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src-tauri/capabilities/default.json | 增加 `hub-client` 权限集 | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src-tauri/src/lib.rs | 引入 `hub_client` 模块，Hub 模式及未配置更新源时跳过 updater，Hub 模式跳过本地后端；个人版默认名改为“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/src/tray.rs | 托盘 tooltip 动态读取配置 `product_name`，默认及退出拦截文案改为“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/locales/en.json | 增加 Hub 登录页品牌英文文案（`login.hubBrand` / `login.hubSignIn`） | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src/locales/zh.json | 增加 Hub 登录页品牌中文文案（`login.hubBrand` / `login.hubSignIn`） | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src/pages/Login/index.tsx | 改造 Hub 模式品牌登录页与语言切换/条款交互，标准登录页切换为 `newdee-hub-logo.png` 并保留 `.loginTitle`/`.loginHint` 排版类名 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/pages/Login/index.module.less | 适配 Hub 登录页样式并保留 `.loginTitle`/`.loginHint`/`.termsScroll` 字号语义 token | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/pages/Login/index.test.tsx | 同步更新 Hub 登录页单元测试断言 | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src/tauri/BackendLoadingPage.module.less | 调整 `.card`/`.logo` 居中布局 | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| scripts/pack-tauri/finalize_tauri_bootstrap.mjs | 支持 `--dist` 参数区分 `dist-tauri` 与 `dist-tauri-hub` | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src-tauri/tauri.conf.json | 桌面端 `productName`/窗口标题改为“新小蝶桌面端”、`mainBinaryName` 改为 `newdee-desktop`、`identifier` 改为 `io.newdee.qwenpaw.desktop`、图标与 NSIS 图标指向 `assets/newdee/`，并将 `plugins.updater` 置 `null` 禁用官方更新源 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src-tauri/src/updates.rs | 未配置更新源时安全短路桌面端检查与安装命令（`is_updater_enabled`） | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| scripts/pack-tauri/sync_tauri_version.mjs | 支持在未配置更新源/公钥时生成无官方更新源的 `tauri.version.conf.json` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| scripts/pack-tauri/build_macos_pyinstaller.sh | macOS 打包脚本图标源切换至 `newdee/icon.png`，按 `productName` 动态定位 `.app` 并支持 `ARTIFACT_PREFIX` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| scripts/pack-tauri/build_win_pyinstaller.ps1 | Windows 打包脚本图标源切换至 `newdee/icon.png` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/src/macos_dev_bundle.rs | 调试 `.app` 图标指向 `scripts/pack/assets/newdee/icon.icns` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/src/notification_delivery.rs | 桌面通知应用名与权限报错文案改为“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/src/notification_delivery/windows.rs | Windows Toast `DisplayName` 兜底改为“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/src/startup_diagnostics.rs | 原生启动报错、更新提示弹窗标题与日志头改为“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/src/updates/coordination.rs | 更新协调提示与阻塞文案改为“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/src/updates/windows.rs | Windows 更新等待对话框标题与文案改为“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/src/updates/guard.rs | 多窗口并发更新锁提示改为“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/nsis-hooks.nsh | Windows 调试快捷方式名称与图标引用 `${PRODUCTNAME}` / `${MAINBINARYNAME}`，同步清理新旧调试脚本 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src-tauri/nsis/manage-install-processes.ps1 | 安装/升级进程检查同时兼容 `newdee-desktop.exe` 与旧版 `qwenpaw-desktop.exe` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src-tauri/nsis/qwenpaw-desktop-debug.cmd | 调试启动脚本标题与日志路径适配 `newdee-desktop` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src-tauri/nsis/qwenpaw-desktop-debug.ps1 | 调试启动脚本改为拉起并监听 `newdee-desktop.exe` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src-tauri/src/backend.rs | 停止服务阻塞错误提示改为“新小蝶”，日志文件名设为 `newdee-desktop` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src-tauri/src/backend/runtime.rs | 后台版本冲突及占用提示改为“新小蝶” / “新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/nsis-languages/SimpChinese.nsh | 安装器中文提示与命令行 PATH 页文案统一引用 `${PRODUCTNAME}` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/nsis-languages/English.nsh | 安装器英文提示与命令行 PATH 页文案统一引用 `${PRODUCTNAME}` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/nsis-languages/Indonesian.nsh | 安装器印尼语文案中的 QwenPaw / qwenpaw 替换为 `${PRODUCTNAME}` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/nsis-languages/Japanese.nsh | 安装器日语文案中的 QwenPaw / qwenpaw 替换为 `${PRODUCTNAME}` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/nsis-languages/PortugueseBR.nsh | 安装器巴西葡语文案中的 QwenPaw / qwenpaw 替换为 `${PRODUCTNAME}` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src-tauri/nsis-languages/Russian.nsh | 安装器俄语文案中的 QwenPaw / qwenpaw 替换为 `${PRODUCTNAME}` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/tauri.html | 桌面端入口页 `<title>` 及首帧加载骨架改为“新小蝶桌面端”蓝白风格，样式外链至 `src/tauri/boot.css` 以避免触发 Tauri CSP nonce 导致 `'unsafe-inline'` 失效 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/index.html | Web 控制台 `<title>`、favicon 与首帧加载骨架改为“新小蝶桌面端”蓝白风格 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/vite.config.ts | 桌面端开发服务器对 `node_modules` 下真实存在的 `.svg?import` 预置 `safeModulePaths` 放行并将 `/node_modules/.vite/deps/` 设为 `no-cache`，防止 WKWebView 抢跑或复用旧依赖缓存导致 SVG 返回 `image/svg+xml` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/tauri/DesktopClient.tsx | 桌面端启动等待页替换为 `newdee-hub-logo.png` 与“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/tauri/DesktopClient.module.less | 启动等待页浅色渐变改为新小蝶蓝白背景与蓝色焦点环，`.shell` 增加 `display: flow-root` 防止过渡帧外边距塌陷 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/tauri/BackendLoadingPage.tsx | 加载页兜底 Logo 与 `alt` 替换为 `newdee-hub-logo.png` / “新小蝶” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/tauri/bootstrap.tsx | 桌面端首次启动锁定默认浅色（`light`）与默认中文（`zh`） | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/contexts/ThemeContext.tsx | 默认主题模式由 `system` 改为 `light` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/i18n.ts | 无缓存且非单测环境时默认初始化语言改为 `zh` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/styles/tokens.css | 主品牌强调色由官方橙 `#ff7f16` 切换为新小蝶蓝 `#2f6cff` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/App.tsx | `getAppThemeToken` 默认 `colorPrimary` 切换为 `#2f6cff`（深色 `#5b8cff`）并显式设置 `colorTextLightSolid: "#ffffff"` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/styles/workspace.css | 补全非禁用实心主按钮的 `--qwenpaw-color-text-on-primary` 与白色文字前景色，避免主按钮退化为黑色文字 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Chat/components/ChatHeaderTitle/index.tsx | 顶部当前会话与切换菜单中的空标题及默认占位 `"New Chat"` 改为通过 `chat.newChat` 本地化显示（中文“新对话”） | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Chat/OptionsPanel/defaultConfig.ts | 聊天默认主题主色改为 `#2f6cff`，`leftHeader.title` 改为“与新小蝶协作” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/pages/SettingsCenter/themePresets.ts | 新增并置顶“新小蝶蓝”作为默认主题预设 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/layouts/AppBrand.tsx | 侧栏品牌标识替换为 `newdee-hub-logo.png` 与“新小蝶”字样，更新角标改用 `#2f6cff`，并停用浏览器端对官方 PyPI 与 FAQ 的更新请求 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/layouts/index.module.less | 新增侧栏品牌锁合排版样式（`.brandLockup` / `.brandMark` / `.brandName`），更新弹窗横幅改用品牌蓝渐变背景 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/layouts/Header.tsx | 移除顶栏及移动菜单中的官方文档资料与 GitHub 外链入口及悬空分隔线 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/layouts/SidebarSettingsPanel.tsx | 隐藏左下角快捷菜单中的 6 项官方外链（教程/更新日志/常见问题/功能演示/GitHub/关于） | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/layouts/registry/builtinMenu.ts | 隐藏设置菜单中的 `core.community`（社区与消息）入口，避免出现在扩展设置或侧栏快捷导航配置中 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/SettingsCenter/index.tsx | 从设置中心 `SETTINGS_GROUPS` 移除并显式屏蔽 `core.community`（社区与消息）入口，防止落入扩展设置 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/SettingsCenter/useSidebarEntryGroups.ts | 过滤设置快捷导航组中的 `core.community` 入口 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/SettingsCenter/index.test.tsx | 补充社区与消息设置入口隐藏的单测断言 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/layouts/Sidebar.test.tsx | 补充内置菜单不再包含 `core.community` 的单测断言 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/os/SettingsApp.tsx | 从桌面 OS 系统设置窗口列表移除 `core.community`（社区与消息）入口 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Market/components/MarketplaceHeader/index.tsx | 隐藏扩展中心顶部切换栏中的“社区”标签页 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Market/components/MarketplaceHeader/index.test.tsx | 同步更新扩展中心顶部切换栏单测，校验“社区”标签页已隐藏 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Market/index.tsx | 屏蔽 `tab=community` 视图分支，访问时回退至默认应用中心 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Market/index.test.tsx | 补充 `tab=community` 回退至应用中心的单测断言 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/components/interaction/NotificationBell.module.less | 将收件箱未读角标文字颜色由 `#23180e` 改为 `var(--app-text-inverse)`（白色）以适配品牌蓝底色 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/components/providerIcon.ts | 将 `qwenpaw-local` 图标切换为本地 `newdee-hub-logo.png` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/components/ProviderIconComponent.tsx | 对 `qwenpaw-local` 图标使用 `object-fit: contain` 避免裁切新小蝶徽标 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/components/providerLetterIcon.tsx | 将 `qwenpaw-local` 字母兜底色由 `#FF7F16` 改为 `#2F6CFF` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/components/providerIcon.test.ts | 更新 `qwenpaw-local` 图标单测断言为 `/newdee-hub-logo.png` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/components/ProviderIconComponent.test.tsx | 补充 `qwenpaw-local` 图标渲染与 `contain` 适配单测 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/utils.ts | 新增 `getProviderDisplayName`，将 `qwenpaw-local` 映射为多语言显示名（保留底层 ID） | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/utils.test.ts | 补充 `getProviderDisplayName` 单元测试 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/components/cards/LocalProviderCard.tsx | 本地模型卡片标题使用 `getProviderDisplayName` 展示“新小蝶 Local” | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/components/modals/LocalModelManageModal.tsx | 本地模型管理弹窗标题使用 `getProviderDisplayName` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/index.tsx | 模型页搜索匹配与可用本地项名称兼容 `getProviderDisplayName` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Settings/Models/GlobalModelDefaults.tsx | 默认模型摘要条传参 `t` 以展示本地化提供商名称 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Chat/ModelSelector/modelSelectorModels.ts | `modelSlotLabel` 使用 `getProviderDisplayName` 解析提供商显示名 | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Chat/ModelSelector/index.tsx | 聊天模型选择器各标题/搜索/弹窗提示统一使用 `getProviderDisplayName` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Chat/ModelSelector/AgentModelSettings.tsx | 智能体模型选项与默认决策模型展示使用 `getProviderDisplayName` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/components/LoopInput/AdvisorSetupPopover.tsx | Advisor 模型选项使用 `getProviderDisplayName` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/pages/Control/CronJobs/components/ExecutionModelSelect.tsx | 定时任务执行模型下拉提供商标签使用 `getProviderDisplayName` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/locales/zh.json | 新增 `models.localProviderName` 为“新小蝶 Local” | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/locales/en.json | 新增 `models.localProviderName` 为 `Newdee Local` | `[NEWDEE]` | 寇子轩 | 2026-12-04 |
| console/src/layouts/MainLayout/routeTitle.ts | 默认路由标题兜底改为“新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/layouts/MainLayout/RouteDocumentTitle.tsx | 文档标题后缀改为 `· 新小蝶桌面端` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/layouts/Sidebar.tsx | 侧栏身份头像 `alt` 与 Hub 模式小字替换为“新小蝶” / “新小蝶 Hub” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/pages/Chat/index.tsx | 默认对话助手昵称改为“新小蝶”，气泡头像改为 `newdee-avatar.png`，欢迎区独立使用 `newdee-hub-logo.png` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/pages/Chat/components/ChatWelcome.module.less | 欢迎区品牌图改为 `object-fit: contain` 不裁切圆形遮罩 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/stores/localAvatarStore.ts | 默认 `DEFAULT_AVATAR` 改为 `newdee-avatar.png` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/hooks/useSessionFavicon.ts | 会话运行/未读动态标签页图标由 `online.svg` 替换为新小蝶蓝色蝶标 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/pages/Hub/components/HubShell.tsx | Hub 管理侧栏品牌标识替换为“新小蝶 Hub” / “新” / “新小蝶” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/os/BootScreen.tsx | OS 启动页品牌名改为“新小蝶 OS” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/os/DesktopOS.tsx | OS 桌面水印图标与名称改为 `newdee-hub-logo.png` / “新小蝶 OS” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/os/MenuBar.tsx | OS 菜单栏图标与提示改为 `newdee-hub-logo.png` / “新小蝶” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/locales/zh.json | 批量替换 88 处用户可见中文品牌词条为“新小蝶” / “新小蝶桌面端” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| console/src/locales/en.json | 批量替换 88 处用户可见英文品牌词条为“Newdee” / “newdee-desktop” | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| src/qwenpaw/app/chats/utils.py | `build_env_context` 运行时身份改为新小蝶助手（Newdee），移除官方 GitHub 与文档链接 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| src/qwenpaw/runtime/prompt_contributors.py | 目录上下文提示中 `internal QwenPaw state` 改为 `internal platform state` | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| src/qwenpaw/agents/md_files/ | 预置 `zh/en/ru/id` 默认 `PROFILE.md` 为新小蝶助手，更新 `qa/{zh,en,ru}/` 内置 QA 档案文案 | `[NEWDEE]` | 寇子轩 | 2026-12-03 |
| src/qwenpaw/app/_app.py | 新增 `app.state.plugins_ready` 事件，在 Phase 2 插件加载与 `activate_all_loaded()` 全量激活完成后才置位 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/app/routers/healthz.py | `/api/healthz` 返回 payload 增加 `plugins_ready` 就绪状态字段 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/app/routers/frontend_plugin.py | `GET /api/frontend_plugin` 在 `plugins_ready` 未就绪时返回 `503`，防止向前端吐出未含 Phase 2 插件的半成品列表 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/plugins/pluginRuntimeCleanup.ts | 新增 `executedPluginVersions` 记录已执行前端插件版本并在 `removePluginRuntime` 时清理 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/plugins/usePluginLoader.ts | `fetchFrontendPlugins` 遇到 `503` 时按退避策略重试直到后端插件就绪，并跳过重复执行同版本脚本 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/plugins/PluginContext.tsx | `PluginProvider` 向 `loadAllPlugins` 传入 `AbortController.signal`，在卸载时取消未完成的启动重试 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/plugins/usePluginLoader.test.ts | 补充 `503` 重试与幂等防重前端插件加载单测 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| tests/unit/app/routers/test_plugins_router_lifecycle.py | 补充 `/api/frontend_plugin` 在 `plugins_ready` 未置位时返回 `503` 的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| tests/unit/app/routers/test_healthz.py | 补充 `/api/healthz` 返回 `plugins_ready` 字段的断言 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/pages/Chat/index.module.less | 在桌面端全局收紧 `.qwenpaw-bubble`、`bubble-content-wrapper` 及其直接子项与 `bubble-content` 的 `min-width: 0; max-width: 100%`，并允许 Markdown 表格单元格 `white-space: normal` 自动换行，防止宽代码块或表格撑爆整条气泡导致右侧内容截断 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/pages/Chat/index.module.test.ts | 补充桌面端气泡防撑宽与 Markdown 表格换行样式单测断言 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/providers/model_info.py | 为 `ModelInfo` 增加 `effective_credit_multiplier` 字段以承接企业 Hub 积分倍率目录字段 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/providers/provider_catalog.py | 注册内置 `PROVIDER_ENTERPRISE_HUB`（`id="newdee-enterprise-hub"`）至 `BUILTIN_PROVIDERS` | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/providers/provider_discovery_policy.py | 为内置 `newdee-enterprise-hub` 注册发现策略（目录由企业 Hub 连接管理，禁用常规自动发现） | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/providers/provider_manager_persistence.py | 增加 `_migrate_superseded_plugin_providers`，启动时将旧插件路径 `providers/plugin/newdee-enterprise-hub.json` 迁移到内置目录 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/app/workspace/bootstrap_factory.py | 在内置生命周期 Hook 列表注册 `EnterpriseBeginTurnHook` 与 `EnterpriseEndTurnHook` | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/plugins/loader.py | 声明 `BUILTIN_SUPPRESSED_PLUGIN_IDS` 并在插件发现阶段跳过已内建的 `newdee-enterprise-hub` 磁盘插件 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/app/routers/plugins.py | `_list_plugins_from_disk` 同步跳过 `BUILTIN_SUPPRESSED_PLUGIN_IDS`，避免已安装页与前端插件加载器重复暴露 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| src/qwenpaw/app/_app.py | 挂载内置 `/api/newdee-enterprise-hub` 路由并在启动阶段异步触发企业 Hub 模型目录刷新 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/layouts/registry/sidebarEntries.ts | `partitionSidebarEntries` 的 `global` 组同样排除固定侧栏项，避免设置项勾选冲突 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/layouts/registry/builtinRoutes.tsx | 注册内置 `/enterprise-hub` 路由及 `/plugin/newdee-enterprise-hub` 兼容重定向路由 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/layouts/registry/builtinRoutes.test.tsx | 同步更新 `EXPECTED_ROUTES` 路由清单断言 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/layouts/Sidebar.tsx | 将左下角卡片拆分为左侧（头像+名称，标准模式跳转 `/enterprise-hub` 并动态显示企业账号与状态）和右侧设置按钮（弹出快捷菜单），并在 Hub 模式下保持设置交互 | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| console/src/layouts/sidebarA.module.less | 适配左下角 `.identity` 左右分离热区（`.identityMain` / `.identitySettingsBtn`）及企业 Hub 连接状态点样式 | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| console/src/layouts/Sidebar.render.test.tsx | 同步更新左下角设置触发按钮单测，补充 `/enterprise-hub` 跳转与企业账号状态实时刷新断言 | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| console/src/pages/SettingsCenter/useSidebarEntryGroups.ts | 在 Hub 模式下从侧栏快捷方式设置组过滤 `core.enterprise-hub` | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/pages/SettingsCenter/index.tsx | 将企业 Hub 加入设置中心 `global` 分组并在 Hub 模式下隐藏 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/App.tsx | 按 `hubMode` 开关同步切换客户端 `usage_submission_id` 企业归因注入 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/pages/Settings/Models/components/providerIcon.ts | 将 `newdee-enterprise-hub` 厂商图标映射为本地 `newdee-hub-logo.png` | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/pages/Settings/Models/components/ProviderIconComponent.tsx | 对 `newdee-enterprise-hub` 使用 `object-fit: contain` 避免裁切徽标 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/pages/Settings/Models/components/providerLetterIcon.tsx | 新增 `newdee-enterprise-hub` 字母头像兜底品牌蓝 `#2F6CFF` | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/pages/Chat/chatPayload.ts | 发送请求变换管线末尾注入企业 Hub `usage_submission_id` | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/pages/Chat/HostBubbles.tsx | 在助手回复卡片底部原生挂载 `EnterpriseTurnCredits` 单轮积分结算组件 | `[NEWDEE]` | 寇子轩 | 2026-12-07 |
| console/src/locales/zh.json | 新增 `nav.enterpriseHub`、`settingsCenter.descriptions.enterpriseHub` 及侧栏 `connectEnterpriseHub` / `enterpriseHubConnected` / `enterpriseHubExhausted` 中文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| console/src/locales/en.json | 新增 `nav.enterpriseHub`、`settingsCenter.descriptions.enterpriseHub` 及侧栏 `connectEnterpriseHub` / `enterpriseHubConnected` / `enterpriseHubExhausted` 英文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| console/src/pages/Settings/Agents/components/AgentGallery.tsx | 放开 `default` 智能体列表行内与详情弹窗中的编辑入口，保留禁用/删除/置顶/拖拽保护 | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| console/src/pages/Settings/Agents/components/AgentBackendFields.tsx | 新增 `locked` 参数用于在编辑 `default` 智能体时隐藏引擎切换卡片并维持底层表单字段 | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| console/src/pages/Settings/Agents/components/AgentModal.tsx | 编辑 `default` 智能体时对 `AgentBackendFields` 传入 `locked` | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| console/src/pages/Settings/Agents/index.tsx | 支持对 `default` 智能体安全重命名，并在未改名时保留 `"Default Agent"` 占位符以维持多语言切换 | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| console/src/pages/Settings/Agents/components/AgentGallery.test.tsx | 同步更新 `default` 智能体详情及编辑按钮可点击的单测断言 | `[NEWDEE]` | 寇子轩 | 2026-12-08 |
| src/qwenpaw/plugins/loader.py | 扩展 `BUILTIN_SUPPRESSED_PLUGIN_IDS` 抑制已内建的 `newdee-marketplace` 旧版磁盘插件 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| src/qwenpaw/app/_app.py | 挂载内置 `/api/newdee-marketplace` 路由 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/pages/Settings/PluginManager/index.tsx | 隐藏官方插件与插件市场 Tab，新增内建「新小蝶插件市场」Tab 并联动已安装列表刷新 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/pages/Settings/PluginManager/index.test.tsx | 适配隐藏官方/市场 Tab 并新增 `newdee-market` Tab 断言 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/locales/zh.json | 新增 `pluginManager.newdeeMarketTitle` 中文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/locales/en.json | 新增 `pluginManager.newdeeMarketTitle` 英文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/pages/Market/components/MarketplaceHeader/index.tsx | 透传 `styles.header` 类名给 `PageHeader` 以固定桌面端高度 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/pages/Market/components/MarketplaceHeader/index.module.less | 桌面端固定扩展顶部栏 `min-height`，避免切换「应用 / 插件 / 技能」时高度跳动 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/pages/Market/components/MarketplaceHeader/index.test.tsx | 补充 `MarketplaceHeader` 在有无 `extra` 时保持一致头部样式类的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/pages/Settings/PluginManager/hooks/usePluginManager.ts | 隐藏四个内置官方技能 Hub 插件（`aliyun-hub`、`clawhub-hub`、`modelscope-hub`、`qwenpaw-hub`）的 UI 展示与更新计数 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/pages/Settings/PluginManager/hooks/usePluginManager.test.ts | 补充隐藏四个内置官方技能 Hub 插件并保留其他 Hub 插件的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/contexts/DesktopUpdateContext.tsx | 新增 `checking` 状态与 `checkForUpdate` 方法，支持点击版本号主动检查更新并合并并发请求 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/layouts/AppBrand.tsx | 桌面端左上角版本号支持始终点击检查更新、弹出更新弹窗，其他异常或未就绪结果统一按已是最新版提示，保持 `versionBadge` 位于 `<Badge>` 内层，并在更新弹窗横幅中渲染 `newdee-avatar.png` 新小蝶机器人插画 | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| console/src/locales/zh.json | 新增 `sidebar.updateModal.clickToCheck` / `upToDate` / `checkFailed` 中文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/locales/en.json | 新增 `sidebar.updateModal.clickToCheck` / `upToDate` / `checkFailed` 英文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/contexts/DesktopUpdateContext.test.tsx | 补充 `checkForUpdate` 手动检查结果与并发合并单测 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| console/src/layouts/AppBrand.test.tsx | 同步品牌头像路径，补充桌面端点击版本号检查更新弹窗、`versionBadge` 内层样式及非可用更新兜底提示单测 | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| console/src/layouts/index.module.less | 重设更新弹窗横幅为新小蝶蓝渐变风格并搭配右侧探出的新小蝶机器人布局 | `[NEWDEE]` | 寇子轩 | 2026-12-09 |
| src/qwenpaw/tauri/entry.py | 桌面端入口默认设置 `QWENPAW_DISABLE_KEYRING=1`，跳过系统钥匙串改用 `.master_key`（0600），避免 ad-hoc 签名打包或升级后触发 macOS 钥匙串密码弹窗 | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| tests/unit/tauri/test_entry.py | 补充桌面端默认禁用系统钥匙串及保留显式环境变量覆盖的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| console/src/pages/Settings/PluginManager/components/InstalledPluginList.tsx | 移除已安装插件卡片与移动端行中的 `<CommunityFeedback />`，隐藏「重试社区关联 / 反馈与讨论」并停止后台社区探测 | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| console/src/pages/Settings/PluginManager/hooks/usePluginColumns.tsx | 移除已安装插件桌面表格列中的 `<CommunityFeedback />` | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| console/src/pages/Settings/PluginManager/components/InstalledPluginList.test.tsx | 补充卡片与列表视图不渲染社区关联/反馈按钮的单测断言 | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| src/qwenpaw/app/migration.py | 启动时自动将已有工作区 `PROFILE.md` 中的“新碟数科”修正为“新蝶数科”，兼容在线更新后的旧工作区 | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| console/src/layouts/AppBrand.tsx | 手动点击版本号检查更新时不再右侧闪现 `<SyncOutlined>` 图标，且检查期间保持版本号文案与 Tooltip 静态无感 | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| console/src/layouts/index.module.less | 固定 `.appBrandLogo` `flex: 0 0 auto` 防止“新小蝶”被截断，改用 `1px` 竖线 `.logoDivider` 释放横向空间，并将 `.brandMark` 放大至 `28px` | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| console/src/layouts/AppBrand.test.tsx | 补充手动检查更新无视觉闪烁、后台下载仍保留旋转图标的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-10 |
| src/qwenpaw/constant.py | 新增 `BOOTSTRAP_GUIDANCE_MESSAGE_TAG` 并加入 `SYNTHETIC_USER_MESSAGE_TAGS`，将首次引导消息与真实用户输入分离 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| src/qwenpaw/agents/context/scroll/memoryspace.py | `_SYNTHETIC_USER_TAGS` 同步补充 `bootstrap_guidance`，保持与 `SYNTHETIC_USER_MESSAGE_TAGS` 一致 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| src/qwenpaw/hooks/bootstrap/bootstrap_hook.py | 首次引导不再改写用户消息正文，改为前置插入带 `BOOTSTRAP_GUIDANCE_MESSAGE_TAG` 的合成引导消息 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/utils/agentDisplayName.ts | 兼容将旧版 `default` 智能体名称 `"Default"` 视为默认占位符并回显本地化“默认智能体” | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/pages/Settings/Agents/index.tsx | 编辑 `default` 智能体时复用 `isDefaultAgentPlaceholderName` 兼容 `"Default"` 占位符 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/utils/utils.test.ts | 补充 `getAgentDisplayName` 对 `"Default"` 占位符的单元测试 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| src/qwenpaw/services/enterprise_hub.py | 仅在真实调用 `EnterpriseHubProvider` 后记录轮次企业积分归因快照，避免非企业模型误挂载并补齐会话级清理 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| src/qwenpaw/app/routers/enterprise_hub.py | `/turn-scope` 对已结束且未触发企业调用的轮次返回空 `hub_bindings` 并隐藏内部字段 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| src/qwenpaw/token_usage/turn_usage.py | 在 `resolve_turn_usage` 中持久化写入 `accounting` 至 `qwenpaw_turn_usage.usage` 并随 SSE 下发 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| src/qwenpaw/app/channels/base.py | 轮次清理 `_clear_session_turn_usage` 时同步清理企业归因暂存状态 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/pages/Chat/turnUsage.ts | 兼容仅含 `accounting` 的 `turn_usage` 负载解析 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/pages/Chat/HostBubbles.tsx | 将企业积分渲染迁移至 `responseFooter`，与复制按钮及消息时间共处同一底栏基线 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/pages/Chat/HostBubbles.module.less | 新增 `.responseFooter` 统一底栏容器样式，实现底栏操作区与积分指示同排对齐 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/pages/EnterpriseHub/TurnCredits.tsx | 重构为消息底栏一体式极简指示与点击展开“积分计费明细”浮层（去除“· 结算中”与冗余对账行，通过 `/models` 映射展示模型名称） | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/pages/EnterpriseHub/TurnCredits.module.less | 重构为底栏无边框触发器 + 分层不透明算力明细浮层样式，新增波形计量条动效与 `prefers-reduced-motion` 适配 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/components/SessionItem/sessionItem.module.less | 修复桌面端 `.moreBtn` 撑高行高导致虚拟列表相邻选中/悬浮对话项垂直重叠的问题（`margin-block: -5px` 并留出 `4px` 行间距） | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/pages/EnterpriseHub/index.tsx | 移除「账号与额度」中与上方重复的 4 张汇总底卡，将有效字段（个人额度、重置日期）整合至右上角「配额分布」卡片 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/pages/EnterpriseHub/index.module.less | 为右上角「配额分布」卡片新增底部分隔栏 `.gaugeMeta` 样式以展示个人额度与重置日期 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/layouts/Sidebar.tsx | 隐藏左侧边栏底部「近 7 天用量」入口（保留独立 `SidebarUsage` 与设置页用量路由） | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| console/src/pages/EnterpriseHub/TurnCredits.test.tsx | 新增企业积分持久化回显、非企业模型隐藏、长轮次防闪回及超时手动刷新单测 | `[NEWDEE]` | 寇子轩 | 2026-12-11 |
| src/qwenpaw/services/enterprise_hub.py | 新增个人模式本地状态持久化（`personal_mode.json`）、固定测试邀请码校验及与企业登录互斥的身份切换逻辑 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| src/qwenpaw/app/routers/enterprise_hub.py | 新增 `/personal-connect` 与 `/personal-disconnect` 接口支持个人邀请码登录与退出 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| tests/unit/test_enterprise_hub.py | 同步更新 `/status` 断言并补充个人模式启用、校验与模式切换单测 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/api/modules/enterpriseHub.ts | 扩展 `personalMode` 状态字段、`isDesktopAccessAuthorized` 及个人模式登录/退出 API | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/App.tsx | `EnterpriseHubGuard` 支持企业登录或个人模式双态准入放行 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/App.runtime.test.tsx | 补充 `EnterpriseHubGuard` 在个人模式准入与退出退回的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/layouts/Sidebar.tsx | 个人模式下隐藏企业 Hub 菜单、左下角显示个人模式状态并点击打开快捷菜单 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/layouts/SidebarSettingsPanel.tsx | 个人模式下提供「切换登录模式」入口以退出个人模式并返回登录页 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/layouts/Sidebar.render.test.tsx | 补充个人模式身份展示、隐藏 Hub 导航与切换登录模式单测 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/pages/Settings/Models/index.tsx | 个人模式/未连接企业 Hub 时隐藏 `newdee-enterprise-hub` 模型提供商卡片 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/locales/zh.json | 新增个人模式侧边栏及切换登录模式中文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/locales/en.json | 新增个人模式侧边栏及切换登录模式英文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/pages/EnterpriseHub/index.tsx | 重构独立登录页为居中卡片与「企业用户 / 个人用户」双 Tab（默认企业用户），接入个人邀请码登录并锁定双 Tab 高度 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/pages/EnterpriseHub/index.module.less | 新增居中磨砂卡片、无框 Logo、新小蝶机器人背景图、滑动 Tab 指示器与固定高度表单样式 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| console/src/pages/EnterpriseHub/index.test.tsx | 新增独立双 Tab 登录页默认选中、切换与邀请码校验单测 | `[NEWDEE]` | 寇子轩 | 2026-12-14 |
| src/qwenpaw/services/personal_license.py | 新增离线设备指纹采集、申请码与申请文件生成、多格式授权提取、Ed25519 邀请码验签及内置测试码 `NEWDEE2026` 校验模块 | `[NEWDEE]` | 寇子轩 | 2026-12-15 |
| src/qwenpaw/services/enterprise_hub.py | 接入离线 Ed25519 个人授权持久化（`personal_license.json`）、申请码生成与两步激活（`activate_personal` / `connect_personal`），退出保留授权支持一键进入 | `[NEWDEE]` | 寇子轩 | 2026-12-15 |
| src/qwenpaw/app/routers/enterprise_hub.py | 新增 `/personal-request`、`/personal-request-file` 与 `/personal-activate` 接口，支持申请码导出、两步激活与已授权设备免码进入 | `[NEWDEE]` | 寇子轩 | 2026-12-15 |
| console/src/api/modules/enterpriseHub.ts | 扩展 `personalLicense` 类型、申请码生成与下载、`activatePersonal` 及已激活设备进入工作空间接口 | `[NEWDEE]` | 寇子轩 | 2026-12-15 |
| console/src/layouts/Sidebar.tsx | 个人模式下优先展示离线授权中的用户名与公司名 | `[NEWDEE]` | 寇子轩 | 2026-12-15 |
| console/src/pages/EnterpriseHub/index.tsx | 个人 Tab 改造为默认激活页（拖入/选择 `.lic`/`.txt`/`.json` 文件或输入激活码 + 一键清空）、申请码生成/导出/复制、丝滑激活过渡动画、本机已激活凭证卡与顶部表单校验提示 | `[NEWDEE]` | 寇子轩 | 2026-12-15 |
| console/src/pages/EnterpriseHub/index.module.less | 新增拖拽上传区、无框申请码令牌栏位、激活校验动效舞台、本机已激活凭证卡、居中链路与固定高度无抖动样式 | `[NEWDEE]` | 寇子轩 | 2026-12-15 |
| console/src/pages/EnterpriseHub/index.test.tsx | 更新并补充个人申请码、顶部校验弹窗、拖拽文件激活、两步停留确认及 Tab 切换状态复位单测 | `[NEWDEE]` | 寇子轩 | 2026-12-15 |
| tests/unit/test_enterprise_hub.py | 更新并补充申请码文件、Ed25519 签名校验、设备绑定、过期拦截、`/personal-activate` 与 `NEWDEE2026` 单测 | `[NEWDEE]` | 寇子轩 | 2026-12-15 |
| console/src/layouts/DockableSidebar.tsx | 新增 `dockable` 属性以支持禁用侧边栏悬浮拖拽手柄及拖拽悬浮能力 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/layouts/Sidebar.tsx | 传入 `dockable={false}` 隐藏左下角侧边栏拖拽按钮并保持侧边栏固定停靠 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/layouts/sidebarA.module.less | 移除 `.identityMain` 原先为拖拽按钮预留的 `margin-right: 26px` | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/layouts/DockableSidebar.test.tsx | 补充 `dockable={false}` 时隐藏拖拽按钮并保持停靠状态的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/layouts/Sidebar.render.test.tsx | 更新侧边栏渲染单测：验证拖拽按钮已隐藏、扁平导航列表直接带标签渲染与超限折叠、以及 `SidebarAgentAccordion` 集成 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/components/SessionItem/index.tsx | 新增 `hideIdleDot`、`showInlineTime` 与 `hideInfoCard` 属性，支持去空闲灰点、右侧简短时间与 `···` 无抖动切换、关闭悬停信息弹窗，并优化菜单分组顺序 | `[NEWDEE]` | 寇子轩 | 2026-12-24 |
| console/src/layouts/SidebarSessionList.tsx | 为会话项传入 `hideInfoCard` 关闭悬停信息浮层弹窗 | `[NEWDEE]` | 寇子轩 | 2026-12-24 |
| console/src/components/SessionItem/sessionItem.module.less | 新增紧凑树形会话项样式（`.compactTree` / `.trailingSlot` / `.inlineTime`）与语义字号缩放适配 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/components/SessionItem/SessionItem.test.tsx | 补充紧凑树形模式下隐藏空闲灰点与内联时间展示的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/layouts/Sidebar.tsx | 重构展开态侧边栏为类 WorkBuddy 布局：顶部保留单一「新建任务」胶囊按钮（移除「新建简单会话」）、扁平图标+文字快捷导航列表（含超限折叠与底部「更多设置」入口）及 `SidebarAgentAccordion` 智能体文件夹手风琴 | `[NEWDEE]` | 寇子轩 | 2026-12-25 |
| console/src/layouts/sidebarA.module.less | 新增顶部紧凑双新建按钮、扁平导航列表（`.flatNav*`）、分隔线与智能体会话区语义 Token 样式 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/locales/zh.json | 新增侧边栏快捷导航、智能体手风琴及查看更多会话等中文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/locales/en.json | 新增侧边栏快捷导航、智能体手风琴及查看更多会话等英文文案 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/pages/Chat/components/ChatSessionTransition.module.less | 为非错误态加载提示增加 `220ms` 淡入延迟，消除快速切换智能体/会话时「加载中…」胶囊瞬间闪烁 | `[NEWDEE]` | 寇子轩 | 2026-12-23 |
| console/src/pages/Chat/index.tsx | 空白 `/chat` 路由下切换智能体采用 `key={`${selectedAgent}:${refreshKey}`}` 单帧原子替换，跳过两帧卸载白屏与冗余路由跳转 | `[NEWDEE]` | 寇子轩 | 2026-12-24 |
| console/src/pages/Chat/components/ChatSessionInitializer/index.tsx | 新挂载 SDK 初始空数组不再覆盖 `SessionListPollingController` 已拉回的当前智能体会话列表，消除左侧列表切换闪空 | `[NEWDEE]` | 寇子轩 | 2026-12-24 |
| console/src/pages/Chat/components/ChatSessionInitializer/ChatSessionInitializer.test.tsx | 补充新挂载 SDK 初始空数组反向同步已有会话列表的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-24 |
| console/src/components/SessionItem/SessionActions.tsx | 彻底移除 Ant Design `Popover` 包装，重构为纯净单层 `createPortal` 紧凑下拉菜单（自动边界翻转、右键跟随光标、GPU 无残影淡入淡出） | `[NEWDEE]` | 寇子轩 | 2026-12-24 |
| console/src/components/SessionItem/sessionActions.module.less | 重写为单层 `.portalPanel` GPU 合成层过渡与 `188px` 精致单列菜单样式，彻底避免全局 `.qwenpaw-popover-inner` 的 `backdrop-filter` 闪退残影 | `[NEWDEE]` | 寇子轩 | 2026-12-24 |
| console/src/pages/Settings/Agents/components/AgentGallery.tsx | 将内置 `lightweight`（轻量智能体）纳入不可禁用、不可删除、不可取消固定与不可拖拽排序保护，与 `default` 保持一致（保留编辑与复制） | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/pages/Settings/Agents/components/AgentGallery.test.tsx | 补充 `lightweight` 轻量智能体不可固定切换/拖拽排序/禁用/删除且可编辑复制的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/pages/Settings/Agents/reorder.ts | 将 `lightweight` 纳入顶部固定保护，禁止拖拽移动 `lightweight` 或将其他智能体拖至其上方 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/pages/Settings/Agents/reorder.test.ts | 补充 `lightweight` 固定在 `default` 下方且不可被其他已固定/普通智能体挤占排序的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/layouts/SidebarAgentAccordion.tsx | 侧边栏智能体手风琴固定按 `default` → `lightweight` → 用户置顶 → 普通智能体排序，并隐藏 `lightweight` 的用户置顶角标 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/components/AgentSelector/index.tsx | 隐藏已启用 `lightweight` 智能体的禁用按钮，并将 `lightweight` 归入固定分组与 `default` 保持一致 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| src/qwenpaw/app/routers/agents.py | 后端拦截对内置 `lightweight` 智能体的禁用、删除与取消固定请求，在列表与排序校验中将其固定于 `default` 正下方，并将其默认初始化名称更名为「快捷智能体」/ `Quick Agent` | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| tests/unit/app/routers/test_agents_router.py | 补充 `lightweight` 智能体不可取消置顶且固定位于 `default` 下方的路由单测 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/utils/agentDisplayName.ts | 将 `lightweight` 智能体的默认/历史占位名（含「轻量智能体」/`Lightweight Agent`）映射为本地化 `agent.lightweight.displayName`（「快捷智能体」/`Quick Agent`），保留用户自定义改名 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/utils/utils.test.ts | 补充 `lightweight` 智能体默认占位名映射为「快捷智能体」及自定义改名保留的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/pages/Settings/Agents/index.tsx | 编辑未自定义命名的 `lightweight` 智能体时回显「快捷智能体」并保留多语言占位规范化 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/locales/zh.json | 将 `agent.lightweight.*` 文案与默认名统一更新为「快捷智能体」/「快捷」 | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/locales/en.json | 将 `agent.lightweight.*` 文案与默认名统一更新为 `Quick Agent` / `Quick` | `[NEWDEE]` | 寇子轩 | 2026-12-28 |
| console/src/pages/Agent/MCP/index.tsx | 将创建 MCP 客户端 JSON 导入框的示例配置由预填文本值改为 `placeholder` 占位文本，初始与重置均保持空值便于直接粘贴 | `[NEWDEE]` | 寇子轩 | 2026-12-25 |
| console/src/pages/Agent/MCP/index.test.tsx | 补充 MCP 创建弹窗 JSON 导入框为空值并使用示例 `placeholder` 的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-25 |
| console/src/stores/sidebarStore.ts | 将侧边栏默认快捷导航精简为 `core.cron-jobs`、`core.mcp`、`core.models`、`core.marketplace`（移除默认的「文件」与「运行配置」），并支持旧默认列表一次性平滑迁移 | `[NEWDEE]` | 寇子轩 | 2026-12-25 |
| console/src/stores/sidebarStore.test.ts | 同步更新侧边栏默认快捷导航 `DEFAULT_FOCUS_ITEM_IDS` 单测断言 | `[NEWDEE]` | 寇子轩 | 2026-12-25 |
| console/src/layouts/SidebarSettingsPanel.tsx | 隐藏左下角快捷菜单「外观」子菜单中的「桌面模式」按钮 | `[NEWDEE]` | 寇子轩 | 2026-12-25 |
| console/src/layouts/SidebarSettingsPanel.test.tsx | 同步更新左下角快捷菜单「外观」子菜单隐藏「桌面模式」按钮的单测断言 | `[NEWDEE]` | 寇子轩 | 2026-12-25 |
| console/src/pages/Agent/MCP/index.tsx | 统一 MCP 顶栏固定高度操作槽，将企业 MCP 卡片底部工具按钮改为带文案的「工具&权限」并与启用开关左右对称对齐 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Agent/MCP/index.module.less | 融合 MCP 顶栏与标签栏为单一吸顶头部与贯通分割线，锁定顶栏高度防切换 Tab 跳动，统一 24px/16px 对齐基线，并使搜索框与分段筛选器像素级等高同圆角 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/components/interaction/ServiceCard.tsx | 仅在传入 `onConfigure` 时为卡片容器添加 `.clickable` 指针样式，避免不可点击的企业 MCP 卡片误显示手型光标 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/components/interaction/ServiceCard.module.less | 修复无「配置」按钮时底部 `.trailing` 塌陷至左下角的问题，支持单子项时左侧按钮与右侧开关自动两端对齐 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/EnterpriseHub/TurnCredits.tsx | 识别模型调用失败态，无有效产出/用量时跳过账单轮询并隐藏「核算中 / 待确认」胶囊；多步中途失败仅在确认正向扣费后展示实际积分 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/EnterpriseHub/TurnCredits.test.tsx | 补充模型调用直接失败、运行中转失败及多步中途失败的积分胶囊单测断言 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/app/migration.py | 新增 `ensure_lightweight_agent_exists()`，在启动及初始化阶段为全新安装与老版本升级工作区自动补建并启用内置 `lightweight`（快捷智能体）档案，保留已有自定义配置与路径冲突保护 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/app/_app.py | 在应用启动迁移链（`migrate_legacy_skills_to_skill_pool` 之后）调用 `ensure_lightweight_agent_exists()` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/cli/init_cmd.py | 在 `qwenpaw init` 初始化流程中同步调用 `ensure_lightweight_agent_exists()` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| tests/unit/app/test_migration.py | 新增 `TestEnsureLightweightAgent` 5 项单测，覆盖缺失补建、已启用幂等、历史禁用自动恢复、路径冲突跳过及异常兜底 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| tests/unit/app/test_provider_startup_offload.py | 启动 offload 单测中同步 patch `ensure_lightweight_agent_exists` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| tests/unit/cli/test_init_cmd.py | 更新 `init_cmd` 启动迁移步骤顺序单测以包含 `ensure_lightweight_agent_exists` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src-tauri/src/backend/runtime.rs | Windows 下对 `working.canonicalize()` 剥离 `\\?\` / `\\?\UNC\` 扩展路径前缀再传入 `QWENPAW_WORKING_DIR`，并补充单元测试 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/constant.py | 新增 `strip_windows_extended_prefix` 并在解析 `WORKING_DIR` / `SECRET_DIR` 时剥离 Windows `\\?\` / `//?/` / `/?/` 前缀 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/app/migration.py | 新增 `_migrate_windows_verbatim_workspace_dirs()`，启动时自动清理存量 `config.json` 与 `agent.json` 中已持久化的 `\\?\` 路径前缀 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/app/routers/console.py | `/console/upload` 返回路径前剥离 Windows `\\?\` / `/?/` 前缀，避免预览地址出现 `?/D:/...` 被 `?` 截断 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/app/routers/files.py | 文件预览接口及 `_ALLOWED_ROOT` 范围校验统一剥离 Windows 扩展路径前缀，避免 `is_relative_to` 误报 `OUTSIDE_WORKSPACE` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/_compat/message.py | `_ensure_url_scheme` 解析本地路径前剥离 Windows 扩展路径前缀 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/agents/utils/image_freezing.py | `_local_path_from_url` 解析本地图片前剥离 Windows 扩展路径前缀 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/api/modules/chat.ts | `filePreviewUrl` 兜底剥离 Windows `\\?\` / `//?/` / `/?/` / `?/` 扩展路径前缀 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/utils.ts | `toStoredName` 在按 `?` 切分查询参数前兜底剥离异常 `?/D:/...` / `//?/D:/...` 前缀 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/api/modules/chat.test.ts | 补充 `filePreviewUrl` 处理 Windows 扩展路径前缀的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/utils.test.ts | 补充 `toStoredName` 恢复异常 `?/D:/...` 与 `//?/D:/...` 预览 URL 的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/layouts/sidebarA.module.less | 展开态 `.qwenpaw-layout-sider-children` 外扩内边距（`margin-inline: -10px; padding-inline: 10px`），避免裁剪智能体列表外置滚动槽与按钮焦点环 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/layouts/sidebarAgentAccordion.module.less | `.scrollArea` 固定在侧边栏外侧右间隙预留 `6px` 透明滚动轨道、悬停/滚动按需显隐细胶囊滑块，并将 `scrollbar-width` 隔离在 `@supports not selector(::-webkit-scrollbar)` 内，消除展开会话时滚动条挤占宽度导致的左移抖动；`.accordionInner` 增加 `contain: layout paint` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/layouts/SidebarAgentAccordion.tsx | `.scrollArea` 通过无重渲染 DOM 属性标记 `data-scrolling` 控制惯性滚动滑块显隐，并通过 Ref 稳定 `handleMove` 回调引用 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/layouts/SidebarAgentAccordion.test.tsx | 补充 `.scrollArea` 滚动状态属性生命周期与外置固定滚动槽样式契约单测 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/layouts/useSidebarSessionListData.ts | 通过 Ref 稳定会话点击、删除、重命名、归档与置顶回调引用，避免切换会话或后台轮询破坏 `React.memo(SessionItem)` 触发全列表重渲染 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/components/SessionItem/index.tsx | `MarqueeName` 改为悬停/聚焦按需测量溢出（移除每行常驻 `ResizeObserver` 与挂载同步重排），按语言缓存 `Intl` 时间格式化器，并在 `hideInfoCard` 时跳过悬停卡片计算 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/components/SessionItem/sessionItem.module.less | `.nameTrackOverflow` 仅在 `:hover` / `:focus-visible` 时启用 `will-change: transform`，避免大量常驻合成层拖慢展开动画 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/runtime/protected_prompt.py | 在内置受保护执行契约中补充通用 `Deliverables and scratch files` 规范，约束各类产出物保持单文件完整交付、临时辅助脚本/分片写入系统临时目录并清理、仅通过 `send_file_to_user` 发送最终产物 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| tests/unit/runtime/test_prompt_contributors.py | 补充默认提示词包含通用交付物与临时文件卫生契约的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/features/files-workspace/ResponseArtifactList.tsx | 本轮存在 `send_file_to_user` 最终交付物时仅展示已发送产物、隐藏过程 `write_file`/`edit_file` 中间文件；无发送调用时自动过滤系统临时目录及伴生 `tmp_*` 过程脚本 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/features/files-workspace/ResponseArtifactList.test.tsx | 补充 `send_file_to_user` 优先收敛、系统临时目录与伴生 `tmp_*` 过程文件过滤及发送失败回退单测 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/sessionApi/index.ts | 将 `convertedSessionCache` LRU 容量扩至 24，新增同步缓存检查 `hasCachedSession` 与导航前回调 `prepareSessionNavigation` 并挂载 `hasCachedSession` 至 `bindToOwner()` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/sdkSessionAdapter.ts | 新增 `isWarm(id)`、`markReloading(id)` 与 `hasMessages(id)`，缓存命中时不触发整屏白闪，重访会话切换时保持消息区过渡态并避免有历史消息的会话闪出欢迎页 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/sdkSessionAdapter.test.ts | 补充 `isWarm` 与 `isReady` 分离契约单测 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/components/ChatSessionTransition.tsx | 目标会话已有缓存预热时保持顶栏与底部输入框可见不动，仅通过 `data-message-hydrating` 标记消息区做局部过渡，`ReadyChatWelcome` 对已知非空会话永不渲染初始欢迎页，并将冷加载淡入缩短至 `100ms` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/components/ChatSessionTransition.module.less | 新增 `[data-message-hydrating="true"]` 仅隐藏消息列表区、水合完成后由消息区独立 `140ms` 平滑淡入的过渡样式 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/components/ChatSessionTransition.test.tsx | 补充预热会话切换保持界面可见、`data-message-hydrating` 状态切换且维持水合安全守卫的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/layouts/Sidebar.tsx | 侧边栏切换会话导航前调用 `sessionApi.prepareSessionNavigation` 同步置空新会话活动消息列表，消除 SDK 第一帧把旧会话消息按新 key 冗余重挂载的卡顿 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/components/ChatSessionInitializer/index.tsx | 事件驱动切换会话导航前同步调用 `sessionApi.prepareSessionNavigation` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/components/ChatHeaderTitle/index.tsx | 顶栏切换下拉菜单项改为仅展开时按需构建，并在切换前调用 `sessionApi.prepareSessionNavigation` | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/layouts/SidebarAgentAccordion.tsx | 点击切换会话瞬间用 `switchingSessionId` 立即高亮目标会话项 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| console/src/pages/Chat/index.tsx | 将 `mergedToolRenderers` 与 `pluginCards` 包装抽离为独立 `useMemo`，并注册 `sessionApi.onBeforeSessionNavigate` 在导航同批次内清空活动列表避免旧会话重挂载 | `[NEWDEE]` | 寇子轩 | 2026-12-29 |
| src/qwenpaw/constant.py | 新增 `NEWDEE_DEFAULT_ENABLED_BUILTIN_SKILLS` 与 `NEWDEE_PROTECTED_BUILTIN_SKILLS` 常量，声明默认下发启用且受保护不可删除的新小蝶内置技能（`newdee-creator`） | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| src/qwenpaw/agents/skill_system/workspace_service.py | `SkillService.delete_skill` 拦截 `NEWDEE_PROTECTED_BUILTIN_SKILLS`，禁止从工作区删除受保护内置技能 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| src/qwenpaw/agents/skill_system/pool_service.py | `SkillPoolService.delete_skill` 拦截 `NEWDEE_PROTECTED_BUILTIN_SKILLS`，禁止从技能池删除受保护内置技能 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| src/qwenpaw/app/routers/skills.py | `SkillSpec` / `PoolSkillSpec` 透出 `protected` 字段，并在工作区/技能池的单删与批量删除接口中先拦截 `NEWDEE_PROTECTED_BUILTIN_SKILLS`（返回 409 / `protected_skill` 且不误触发禁用） | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/api/types/skill.ts | `SkillSpec` / `PoolSkillSpec` 类型补充可选 `protected?: boolean` 字段 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Agent/Skills/components/SkillListItem.tsx | 将 `onDelete` 设为可选，无删除回调时隐藏列表项删除按钮 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Agent/Skills/index.tsx | 对 `skill.protected` 受保护技能隐藏卡片与列表视图中的删除入口（保留启用/停用开关） | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Agent/Skills/useSkillsPage.tsx | 单删与批量删除逻辑跳过受保护内置技能 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Settings/SkillPool/components/PoolSkillCard.tsx | 受保护技能隐藏卡片右上角删除菜单 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Settings/SkillPool/components/PoolSkillListItem.tsx | 受保护技能隐藏列表项删除按钮 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Settings/SkillPool/useSkillPool.tsx | 技能池单删与批量删除逻辑跳过受保护内置技能 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Settings/SkillPool/components/PoolSkillCard.test.tsx | 补充受保护内置技能隐藏删除菜单的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| src/qwenpaw/app/migration.py | 新增 `ensure_default_builtin_skills_seeded()` 与 `mark_default_builtin_skills_seeded()`，通过工作区一次性标记文件 `.newdee_seeded_skills.json` 为全新安装与存量升级的默认智能体及所有原生自定义智能体（排除 `lightweight` 与 `qa`）自动导入、下发并启用 `newdee-creator`（按设置语言优先中文），后续尊重用户手动禁用或删除 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| src/qwenpaw/app/routers/agents.py | 新建原生智能体未显式传 `skill_names` 时默认携带 `NEWDEE_DEFAULT_ENABLED_BUILTIN_SKILLS`（排除 `lightweight` 与 `qa`），新建与复制后同步写入 `.newdee_seeded_skills.json` 以保留创建时的技能选择 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| src/qwenpaw/app/_app.py | 在应用启动迁移链（`ensure_qa_agent_exists` 之后）调用 `ensure_default_builtin_skills_seeded()` | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| src/qwenpaw/cli/init_cmd.py | 在 `qwenpaw init` 初始化流程中同步调用 `ensure_default_builtin_skills_seeded()` | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Settings/Agents/components/AgentModal.tsx | 新建原生智能体弹窗默认预选技能池中的 `newdee-creator`（允许用户保存前手动取消勾选） | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Settings/Agents/index.skills.test.tsx | 补充新建智能体弹窗默认预选 `newdee-creator` 的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Chat/index.tsx | `/` 斜杠菜单的 `skillSuggestions` 透传 `skill.description`，支持在指令右侧展示技能简介；`handleEnterEnqueue` 在 `/` 或 `@` 弹窗展开时放行回车键；同时接入 `SlashAwareRequestCard` 将用户气泡中的前导斜杠指令渲染为胶囊 Tag | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Chat/HostBubbles.tsx | 新增 `UserSlashTextCard` 与 `SlashAwareRequestCard`，将发送后的用户消息气泡前导 `/指令` 或 `/技能名` 渲染为统一胶囊 Tag（保留附件卡片与复制原文） | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Chat/HostBubbles.module.less | 新增 `.userSlashText` / `.userSlashBody` 用户气泡斜杠胶囊排版样式 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Chat/components/MessageQueuePanel.tsx | 消息队列项预览同步复用 `SlashCommandTag`，与输入框及消息气泡视觉统一 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| console/src/pages/Chat/index.module.less | 调整 `.suggestionCommand` 为 `flex: 0 0 auto; min-width: 88px; max-width: 180px;` 并为 `.suggestionDescription` 补充 `white-space: normal; word-break: break-word;`，短指令维持 88px 对齐同时让 `/newdee-creator` 与右侧描述完整展示不截断 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| tests/unit/app/test_migration.py | 新增 `TestEnsureDefaultBuiltinSkillsSeeded` 6 项单测，覆盖全新安装中文下发、老版本升级补全、存量自定义智能体补齐且排除 `lightweight`/`qa`/外部引擎、手动禁用/删除保留、自定义同名技能保护与显式英文配置 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| tests/unit/app/routers/test_agents_router.py | 补充新建原生智能体省略 `skill_names` 时默认带 `newdee-creator` 且显式空数组保留选择并写入标记文件的单测 | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| tests/unit/app/test_provider_startup_offload.py | 启动 offload 单测中同步 patch `ensure_default_builtin_skills_seeded` | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
| tests/unit/cli/test_init_cmd.py | 更新 `init_cmd` 启动迁移步骤顺序单测以包含 `ensure_default_builtin_skills_seeded` | `[NEWDEE]` | 寇子轩 | 2026-12-30 |
