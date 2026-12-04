# newdee-local-opener · 【新小蝶】本地文件打开

在 QwenPaw / 新小蝶个人版客户端的**文件预览抽屉**（`FilesDrawer`）与**展开工作区编辑器**（`TabbedEditor`）中，补充**「本地打开」**与**「在访达 / 资源管理器中显示」**按钮，直接调用本机默认软件打开当前文件或定位其所在目录，无需“先另存为再手动打开”。

## 特性

- **零改本体源码**：以独立插件方式运行（`plugin.py` 挂载后端 HTTP 路由 + `opener.js` 前端按钮注入），卸载即完全还原。
- **全场景覆盖**：
  - 聊天中发送的本地文件卡片（如 `test.txt`、`.pdf`、图片等绝对路径附件）
  - 工作区文件（`project` / `workspace` / 多绑定项目目录）
  - 智能体配置文件（`SOUL.md`、`AGENTS.md` 等）与记忆文件
- **跨平台支持**：
  - macOS：`open` / `open -R`（在访达中显示）
  - Windows：`os.startfile` / `explorer /select,<path>`（在资源管理器中显示）
  - Linux：`xdg-open` / 打开所在目录
- **安全与环境隔离**：
  - 复用宿主 `FilePathToolGuardian` 与工作区路径越界检查，禁止越权访问及敏感文件。
  - 自动识别远程 Hub 模式（`QWENPAW_HUB_MODEL_TOKEN` 或非回环域名），在 Hub 模式下自动停用并隐藏按钮。

## 安装与打包

### 方式 A：本地目录安装

```bash
qwenpaw plugin install /Users/kouzixuan/Documents/新碟数科/project/QwenPaw-plugins/tool/newdee-local-opener
```

### 方式 B：打包 ZIP 分发

```bash
cd tool && zip -r /tmp/newdee-local-opener-1.0.0.zip newdee-local-opener \
  -x "*__pycache__*" -x "*.pyc" -x "*.DS_Store" -x "*tests*"
```

在控制台 **扩展 → 安装插件 → 上传 ZIP** 安装即可。

## 验证测试

```bash
# 官方插件规范校验
qwenpaw plugin validate tool/newdee-local-opener

# 后端路由与安全逻辑单测
pytest -v tool/newdee-local-opener/tests/test_local_opener.py

# 前端脚本 DOM 注入与追踪测试
node --test tool/newdee-local-opener/tests/test_opener_js.mjs
```
