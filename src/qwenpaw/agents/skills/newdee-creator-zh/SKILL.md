---
name: newdee-creator
description: "创建、开发、迁移与调试新小蝶插件及应用"
metadata:
  builtin_skill_version: "1.0"
  qwenpaw:
    emoji: "🧩"
    requires: {}
---

# 新小蝶插件与应用开发指南

使用本技能完成以下四类核心任务：

- **从新小蝶 1.x 迁移旧插件到 2.0**：按 **Part A** 检查清单逐项改造。
- **创建新小蝶 2.0 应用插件 / 前端页面 / 常规后端插件**：按 **Part B** 执行。
- **创建新小蝶 2.0 智能体工具插件**：按 **Part C** 完整 8 步流程执行。
- **排查插件不可见、策略拦截或重载丢失**：直接查看文末 **故障排查表**。

> **底层命名说明**：新小蝶桌面端与后端运行时的底层 Python 包名、清单版本字段、CLI 命令与前端挂载全局对象仍保留 `qwenpaw` / `qwenpaw_version` / `window.QwenPaw` 标识符，以保证运行时与生态兼容。编写代码和 `plugin.json` 时请**务必原样保留这些技术标识符**，而界面文案与展示名称统一使用“新小蝶”。

将本文件作为主执行清单，仅在需要完整签名或兼容细则时按需读取参考文档：

- `references/plugin-migration.txt`：1.x → 2.0 官方迁移参考（清单字段表、兼容区间、双版本共存与 FAQ）。
- `references/plugin-api.txt`：完整后端 `PluginApi` 与前端扩展（路由、侧栏、应用页、Hook）签名与示例。

---

## Part A：迁移新小蝶 1.x 工具插件到 2.0

按如下检查清单跟踪迁移进度：

```text
迁移进度：
- [ ] A1：plugin.json 声明包含明确上限 max 的 qwenpaw_version。
- [ ] A2：每个工具函数均添加 @tool_descriptor 装饰器。
- [ ] A3：api.register_tool() 显式传入 enabled=True。
- [ ] A4：在治理层 DEFAULT_REGISTRY 注册工具类型与 Python 函数名映射。
- [ ] A5：通过 register_mode(AgentMode) 向工作区 ToolRegistry 注册工具。
- [ ] A6：通过 register_startup_hook(_inject_bootstrap) 注入引导参数，确保无感热重载不丢失。
- [ ] A7：检查并适配 agentscope 2.0 API 变更（ImageBlock、register_prompt_section 等）。
- [ ] A8：后端入口模块导出顶层实例 `plugin = MyPlugin()`。
- [ ] 验证：安装插件成功且服务端日志无 `is incompatible` 报错。
- [ ] 验证：安装后首条对话即可被智能体识别并调用该工具。
- [ ] 验证：在界面禁用再重新启用后（触发无感重载），工具依然可用。
```

### A1. 修正清单版本约束

在 1.x 中 `min_version` 仅作为元信息；在 2.0 中，加载器会在导入插件前严格校验版本兼容性，不兼容的插件会被记录为 `enabled=false`，且不会执行 `register()`。

版本兼容采用**左闭右开区间**：`>=min, <max`。若省略 `max`，运行时会自动按 `{major}.{minor+1}.0` 推导上限。

| 1.x 清单写法 | 2.0 实际解析区间 | 在 2.0.x 运行时的结果 |
|---|---|---|
| 仅写 `"min_version": "1.1.10"` | `>=1.1.10, <1.2.0` | 判定为不兼容并自动禁用 |

请新增结构化 `qwenpaw_version` 字段（两字段同时存在时优先生效；1.x 运行时会忽略它）：

```json
{
  "qwenpaw_version": { "min": "2.0.0", "max": "3.0.0" }
}
```

如需同一份代码同时兼容 1.x 与 2.0，保留两个字段即可：

```json
{
  "min_version": "1.1.10",
  "qwenpaw_version": { "min": "2.0.0", "max": "3.0.0" }
}
```

### A2. 为所有工具函数添加 `@tool_descriptor`

2.0 内置工具通过 `@tool_descriptor` 声明 `ToolDescriptor` 元数据。插件工具同样必须添加该装饰器，否则 `bootstrap_plugins` 会跳过它们。

```python
from qwenpaw.runtime.tool_registry import tool_descriptor

@tool_descriptor(name="my_tool", description="工具功能说明")
async def my_tool(param: str) -> ToolResponse:
    """工具实现。"""
    ...
```

装饰器会在函数上挂载 `_tool_descriptor` 属性，`bootstrap_plugins` 依赖该属性将工具注册进工作区 `ToolRegistry`。

修改前先检索现有工具函数：

```bash
rg "^(async )?def " tools.py
```

### A3. 调用 `register_tool` 时显式传入 `enabled=True`

```python
api.register_tool(
    tool_name="my_tool",
    tool_func=tool.my_tool,
    description="工具功能说明",
    icon="🔧",
    enabled=True,  # 默认为 False，不显式开启会落入禁用列表
)
```

`enabled` 参数默认值为 `False`。`_resolve_config_gates` 会将 `enabled=False` 的工具放入 `denied` 集合，`ToolRegistry.filter` 会直接过滤掉这些工具，即使它们已经注册。

### A4. 向治理层 `DEFAULT_REGISTRY` 注册

2.0 引入了工具安全治理层，会拦截每一次工具调用。未注册的工具在 Phase 0 会直接返回 DENY，报错 `"Unregistered tool: Xxx"`。治理层独立于工作区 `ToolRegistry`，属于安全闸门。

```python
from qwenpaw.governance.tool_registry import DEFAULT_REGISTRY

DEFAULT_REGISTRY.register("MyTool", "internal", "")           # A4a：注册工具类型
DEFAULT_REGISTRY.register_python_name("my_tool", "MyTool")    # A4b：绑定函数名映射
```

| tool_type | 安全策略 | 适用场景 |
|---|---|---|
| `internal` | 直接放行，不做扫描 | 内部数据处理、子进程调用、业务计算 |
| `network` | 网络策略扫描 | HTTP 请求、外部 API 调用 |
| `file` | 文件系统安全扫描 | 本地文件读写 |
| `shell` | 命令注入检测 + 沙箱检查 | Shell 命令执行 |

第三个参数（`""`）用于指定目标参数名（如 `"query"`、`"url"`、`"file_path"`）；没有单一目标参数时传空字符串即可。

`register_python_name` 显式把 Python 函数名映射到策略名。虽然治理层会自动把 `snake_case` 转为 `PascalCase`，但显式映射更稳妥。

### A5. 通过 `AgentMode` 注册进工作区 `ToolRegistry`

2.0 打包插件工具的标准方式是 `register_mode`。继承 `AgentMode` 并在 `tools()` 中返回工具描述符列表，框架会在 `setup(workspace)` 阶段将其注册进 `workspace.plugins.tool_registry`。

```python
from qwenpaw.modes.base import AgentMode

desc = getattr(tool.my_tool, "_tool_descriptor", None)
if desc is not None:
    class MyToolMode(AgentMode):
        name = "my-tool-mode"
        def tools(self):
            return [desc]

    api.register_mode(MyToolMode)
```

原因：`register_mode` 会注册一个优先级为 `70` 的启动钩子，对所有已有工作区执行 `mode.setup(workspace)`。这是插件工具在首次启动时进入工作区 `ToolRegistry` 的通道；缺少这一步会导致工具直到重载后才出现。

多工具插件可在 `tools()` 中返回全部描述符：

```python
class MyMode(AgentMode):
    name = "my-tool-mode"
    def tools(self):
        return list(descs)  # descs = [getattr(fn, "_tool_descriptor") for fn in funcs]
```

### A6. 注入 Bootstrap 参数，确保无感热重载后不丢失

当智能体配置变更（如用户在界面开关工具、触发治理审批、修改配置）时，新小蝶会执行**无感重载（zero-downtime reload）**。重载期间 `reload_agent()` 会创建新的工作区实例并调用 `bootstrap_plugins(builtin_tool_funcs=...)`，只有出现在 `_bootstrap_kwargs["builtin_tool_funcs"]` 中的函数才会被重新注册，`workspace_created_hook` 和 `register_runtime_hook` 不会再次触发。

因此需要将插件工具函数注入 `_bootstrap_kwargs`，让每次创建或重载工作区时都能零延迟自动注册：

```python
_injected_func = tool.my_tool

def _inject_bootstrap():
    from qwenpaw.plugins.registry import PluginRegistry
    mgr = PluginRegistry().get_workspace_manager()
    if mgr is not None and hasattr(mgr, "_bootstrap_kwargs"):
        funcs = mgr._bootstrap_kwargs.setdefault("builtin_tool_funcs", [])
        if _injected_func not in funcs:
            funcs.append(_injected_func)

api.register_startup_hook("bootstrap_inject_my_tool", _inject_bootstrap, priority=55)
```

多工具插件批量注入所有函数：

```python
_injected_funcs = [tool.search, tool.fetch, tool.analyze]

def _inject_bootstrap():
    ...
    for f in _injected_funcs:
        if f not in funcs:
            funcs.append(f)
```

### A7. 适配 agentscope 2.0 API 变更

| 1.x 旧写法 | 2.0 新写法 |
|---|---|
| `from agentscope.message import ImageBlock` | `from agentscope.message import DataBlock, URLSource` |
| `ImageBlock(type="image", source={"type":"url","url":p})` | `DataBlock(source=URLSource(url=p))` |
| `register_prompt_section(name, provider)` | `register_prompt_section(name=..., after=..., provider=...)`（必须使用关键字参数） |

修改前先全量搜索：

```bash
rg "ImageBlock|VideoBlock|register_prompt_section" .
```

### A8. 检查后端入口导出

后端入口模块必须在顶层导出名为 `plugin` 的实例：

```python
class MyPlugin:
    def register(self, api: PluginApi) -> None:
        ...

plugin = MyPlugin()
```

---

## Part B：创建新小蝶 2.0 应用插件 / 前端扩展 / 非工具插件

非工具插件（包括自定义应用页面、侧边栏入口、后端 HTTP 服务、中间件、定时/生命周期钩子、自定义模型提供商等）只需 `plugin.json` + 对应后端/前端入口文件及 API 调用，无需 `@tool_descriptor`、`DEFAULT_REGISTRY`、`register_mode` 或 `bootstrap_inject`。

### 目录结构

```text
my-newdee-app/
|-- plugin.json          # 插件/应用清单
|-- plugin.py            # 可选：后端入口（API 路由、钩子、业务服务）
|-- frontend/
|   `-- index.js         # 可选：前端入口（页面路由、应用视图、自定义卡片）
|-- requirements.txt     # 可选：Python 依赖
`-- README.md
```

### B1. 清单配置（`plugin.json`）

```json
{
  "id": "my-newdee-app",
  "name": "我的新小蝶应用",
  "version": "0.1.0",
  "type": "general",
  "description": "应用或插件的功能简介",
  "author": "Your Name",
  "entry": {
    "backend": "plugin.py",
    "frontend": "frontend/index.js"
  },
  "dependencies": [],
  "qwenpaw_version": { "min": "2.0.0", "max": "3.0.0" }
}
```

| 字段 | 说明 |
|---|---|
| `type` | 可选 `provider`、`middleware`、`hook`、`command`、`channel`、`frontend` 或 `general` |
| `entry` | 按需声明 `backend` 和/或 `frontend`；纯前端应用可只填 `frontend` |
| `qwenpaw_version` | 区间为 `>=min, <max`，务必显式填写 `max` |
| `meta` | 透传给前端展示的自定义元信息（如工具列表、应用图标、配置声明） |

### B2. 后端入口约定

```python
import logging
from qwenpaw.plugins.api import PluginApi

logger = logging.getLogger("qwenpaw.my_newdee_app")


class MyNewdeePlugin:
    def register(self, api: PluginApi) -> None:
        api.register_startup_hook("my_startup", self._startup, priority=90)
        api.register_shutdown_hook("my_shutdown", self._shutdown, priority=110)

    def _startup(self) -> None:
        ...

    def _shutdown(self) -> None:
        ...


plugin = MyNewdeePlugin()
```

### B3. 常用扩展能力速查

| 业务需求 | 对应 API |
|---|---|
| 挂载后端 HTTP API 路由 | `api.register_http_router` |
| 启动 / 关闭 / 卸载生命周期逻辑 | `register_startup_hook`、`register_shutdown_hook`、`register_uninstall_hook` |
| 注册前端应用页 / 路由 / 侧栏入口 / 聊天卡片 | 前端入口通过 `window.QwenPaw` API 注册（详见 `references/plugin-api.txt`） |
| 为智能体新增可调用工具 | `api.register_tool`（并完整执行 Part C） |
| 接入自定义模型提供商 | `api.register_provider` |
| 随插件内置技能（Skill） | `api.register_skill_provider` |
| 注入系统提示词片段 | `api.register_prompt_section` |
| 注册 `/` 斜杠命令 | `api.register_slash_command` |
| 包裹智能体执行过程 | `api.register_middleware` |
| 拦截运行时请求各阶段 | `api.register_runtime_hook` |
| 打包模式（命令/工具/钩子/提示词） | `api.register_mode` |
| 自定义智能体停止决策 | `api.register_agent_stop_handler` |

在工具函数或业务模块中直接读取用户配置（无需层层传递 `api`）：

```python
from qwenpaw.plugins import get_tool_config

cfg = get_tool_config("my_tool")
```

---

## Part C：创建新小蝶 2.0 智能体工具插件（完整 8 步）

工具插件用于向智能体暴露可调用的函数工具。以下 8 个步骤**全部必填**，缺少任意一步都会触发对应故障（详见故障排查表）。

### 目录结构

```text
my-tool-plugin/
|-- plugin.json
|-- plugin.py            # 入口文件：汇总完成全部注册
|-- tools.py             # 工具函数实现
|-- requirements.txt
`-- README.md
```

### C1. 清单文件（`plugin.json`）

```json
{
  "id": "my-tool-plugin",
  "name": "我的工具插件",
  "version": "1.0.0",
  "type": "general",
  "description": "工具插件功能说明",
  "author": "Your Name",
  "entry": { "backend": "plugin.py" },
  "dependencies": [],
  "qwenpaw_version": { "min": "2.0.0", "max": "3.0.0" },
  "meta": {
    "tools": [
      { "name": "my_tool", "description": "工具说明", "icon": "🔧", "requires_config": false }
    ]
  }
}
```

### C2. 工具函数实现（`tools.py`）

```python
# tools.py
import logging
from qwenpaw.runtime.tool_registry import tool_descriptor
from agentscope.tool import ToolResponse
from agentscope.message import TextBlock

logger = logging.getLogger(__name__)


@tool_descriptor(name="my_tool", description="我的工具说明")
async def my_tool(param: str) -> ToolResponse:
    """工具执行逻辑。"""
    logger.info("my_tool called with param=%s", param)
    return ToolResponse(content=[TextBlock(type="text", text=f"Result: {param}")])
```

### C3–C8. 插件入口完整模板（`plugin.py`）

```python
# plugin.py
import importlib.util
import logging
import os

from qwenpaw.plugins.api import PluginApi
from qwenpaw.governance.tool_registry import DEFAULT_REGISTRY
from qwenpaw.modes.base import AgentMode

logger = logging.getLogger(__name__)
_PLUGIN_DIR = os.path.dirname(os.path.abspath(__file__))


def _load_tool_module():
    tool_path = os.path.join(_PLUGIN_DIR, "tools.py")
    spec = importlib.util.spec_from_file_location("my_tools", tool_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class MyToolPlugin:
    def register(self, api: PluginApi):
        tool = _load_tool_module()
        tool_func = tool.my_tool
        desc = getattr(tool_func, "_tool_descriptor", None)

        if desc is None:
            logger.error("FATAL: my_tool 缺少 _tool_descriptor — 是否漏加 @tool_descriptor？")
            return

        # C3. 配置层：在前端工具管理页展示并默认启用
        api.register_tool(
            tool_name="my_tool",
            tool_func=tool_func,
            description=desc.description,
            icon="🔧",
            enabled=True,
        )

        # C4. 治理层：在安全策略中登记放行
        DEFAULT_REGISTRY.register("MyTool", "internal", "")
        DEFAULT_REGISTRY.register_python_name("my_tool", "MyTool")

        # C5. ToolRegistry 层：注册至工作区，使智能体首次启动即可见
        _mode_desc = desc

        class MyToolMode(AgentMode):
            name = "my-tool-mode"
            def tools(self):
                return [_mode_desc]

        api.register_mode(MyToolMode)

        # C6. Bootstrap 注入层：无感热重载后自动恢复工具注册
        _injected_func = tool_func

        def _inject_bootstrap():
            from qwenpaw.plugins.registry import PluginRegistry
            mgr = PluginRegistry().get_workspace_manager()
            if mgr is not None and hasattr(mgr, "_bootstrap_kwargs"):
                funcs = mgr._bootstrap_kwargs.setdefault("builtin_tool_funcs", [])
                if _injected_func not in funcs:
                    funcs.append(_injected_func)

        api.register_startup_hook("bootstrap_inject_my_tool", _inject_bootstrap, priority=55)

        logger.info("my_tool plugin registered")


plugin = MyToolPlugin()
```

### 多工具插件写法

当单个插件需要注册多个工具函数时：

```python
funcs = [tool.search, tool.fetch, tool.analyze]
descs = [getattr(f, "_tool_descriptor", None) for f in funcs]
descs = [d for d in descs if d is not None]

# C5：一次性返回全部描述符
class MyMultiMode(AgentMode):
    name = "my-multi-mode"
    def tools(self):
        return list(descs)

api.register_mode(MyMultiMode)

# C6：批量注入全部工具函数
_injected_funcs = funcs

def _inject_bootstrap():
    ...
    for f in _injected_funcs:
        if f not in funcs:
            funcs.append(f)

api.register_startup_hook("bootstrap_inject_my_multi", _inject_bootstrap, priority=55)
```

---

## 核心机制与注意事项

### 工具注册的四层体系

2.0 工具插件必须同时打通以下四个独立层级，缺失任意一层都会导致明确故障：

| 注册层级 | 关键 API | 缺失后果 |
|---|---|---|
| 配置层 | `api.register_tool(enabled=True)` | 前端工具管理页不可见或处于禁用态 |
| 安全治理层 | `DEFAULT_REGISTRY.register()` | 智能体调用被拦截：`governance: 'Xxx' is denied by policy` |
| 工作区 ToolRegistry | `api.register_mode(AgentMode)` | 启动后首轮对话智能体看不到工具 |
| Bootstrap 引导层 | `register_startup_hook(_inject_bootstrap)` | 触发无感重载后工具突然消失 |

### 无感热重载机制（Zero-Downtime Reload）

当用户修改智能体配置（如界面开关工具、批准治理策略、编辑智能体设置）时，新小蝶会执行无感重载：

1. `reload_agent()` 创建全新的工作区实例；
2. 停止旧工作区，新工作区无缝接管；
3. 框架使用 `workspace_registry._bootstrap_kwargs` 调用 `bootstrap_plugins(builtin_tool_funcs=...)`；
4. 此时**不会**重新触发 `_fire_workspace_created_hooks()`，`register_mode` 与 `register_runtime_hook` 回调也不会再次执行；
5. 只有 `_bootstrap_kwargs["builtin_tool_funcs"]` 中的函数会被装入新工作区。

因此通过 C6 注入 `_bootstrap_kwargs` 是在不改动框架源码的前提下实现重载零延迟恢复的唯一可靠方式。

### 本地热更新调试

修改插件代码后，无需重启新小蝶服务即可通过接口强制重装生效（端口按实际本地服务端口替换）：

```bash
curl -s -X POST "http://127.0.0.1:22224/api/plugins/install" \
  -H "Content-Type: application/json" \
  -d '{"source": "/path/to/my-plugin", "force": true}'
```

如修改了 Python 代码却未生效，先清理字节码缓存：

```bash
find plugins/ -type d -name __pycache__ -exec rm -rf {} +
```

---

## 故障排查表

| 现象 | 常见原因 | 修复方案 |
|---|---|---|
| 1.x 可用的插件在 2.0 毫无反应 | 版本约束不兼容被禁用 | 搜索日志 `is incompatible`，补充 `qwenpaw_version` |
| 安装后智能体完全看不到工具 | 缺少 `@tool_descriptor` 或未调用 `register_mode` | 补齐 A2 与 A5 |
| 工具刚装好能用，操作界面后消失 | 无感重载清空了未注入的工具 | 补齐 A6（Bootstrap 注入） |
| 报错 `governance: 'Xxx' is denied by policy` | 未在治理层 `DEFAULT_REGISTRY` 注册 | 补齐 A4 |
| 界面已启用工具但智能体仍看不到 | `register_tool` 漏传 `enabled=True` | 显式传入 `enabled=True`（A3） |
| `ImportError: cannot import name 'ImageBlock'` | agentscope 2.0 已移除 `ImageBlock`/`VideoBlock` | 改用 `DataBlock + URLSource`（A7） |
| `TypeError: missing 1 required positional argument: 'after'` | `register_prompt_section` 参数签名变更 | 使用关键字参数并显式传入 `after=`（A7） |
| 前端插件列表看不到该插件 | `qwenpaw_version.min` 过旧或上限不匹配 | 设置 `"min": "2.0.0"` 与明确的 `"max"` |
| `AttributeError: module must export 'plugin'` | 仅定义了类而未导出模块级实例 | 在入口文件末尾添加 `plugin = MyPlugin()` |
| 斜杠命令或模式未立即生效 | 注册动作延后至启动阶段 | 等待启动钩子执行完毕后再验证 |
