# 新小蝶 Hub 客户端

Tauri 桌面客户端，连接企业自建的 QwenPaw Hub。

## 结构

```
console/                  前端与 Rust 外壳
├── src/tauri-hub/        连接页（React）
├── src-tauri/src/hub_client.rs   原生逻辑：探测 / 登录 / token 注入
└── src-tauri/tauri.hub.conf.json 打包配置
```

## 本地构建

```bash
cd console
npm ci
npm run build:tauri-hub
npx tauri build --config src-tauri/tauri.hub.conf.json
```

产物在 `console/src-tauri/target/release/bundle/`。

## 自动打包

推送到 GitHub 后，在 Actions 页面手动触发 **Build Newdee Hub Client**，
或推送 `v*` 标签自动构建并发布 Release。

- Windows：`新小蝶 Hub_x.y.z_x64-setup.exe`
- macOS：`新小蝶 Hub_universal.dmg`（Apple 芯片 + Intel 通用）
