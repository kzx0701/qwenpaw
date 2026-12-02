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
| console/src-tauri/src/lib.rs | 引入 `hub_client` 模块，Hub 模式跳过 `tauri_plugin_updater` 与本地后端 | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src-tauri/src/tray.rs | 按 `is_hub_client` 区分托盘提示文案（新小蝶 Hub / QwenPaw Desktop） | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src/locales/en.json | 增加 Hub 登录页品牌英文文案（`login.hubBrand` / `login.hubSignIn`） | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src/locales/zh.json | 增加 Hub 登录页品牌中文文案（`login.hubBrand` / `login.hubSignIn`） | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src/pages/Login/index.tsx | 改造 Hub 模式品牌登录页与语言切换/条款交互（保留标准登录路径） | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src/pages/Login/index.module.less | 适配 Hub 登录页样式并抽离标准登录页样式 | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src/pages/Login/index.test.tsx | 同步更新 Hub 登录页单元测试断言 | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| console/src/tauri/BackendLoadingPage.module.less | 调整 `.card`/`.logo` 居中布局 | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
| scripts/pack-tauri/finalize_tauri_bootstrap.mjs | 支持 `--dist` 参数区分 `dist-tauri` 与 `dist-tauri-hub` | `[NEWDEE]` | 寇子轩 | 2026-12-02 |
