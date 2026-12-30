---
name: newdee-creator
description: "Create, develop, migrate, and debug Newdee plugins and apps"
metadata:
  builtin_skill_version: "1.0"
  qwenpaw:
    emoji: "🧩"
    requires: {}
---

# Newdee Plugin & App Development Guide

Use this skill for four core tasks:

- **Migrating an existing 1.x tool plugin to 2.0**: follow **Part A**.
- **Creating a Newdee 2.0 app plugin, frontend extension, or non-tool backend plugin**: follow **Part B**.
- **Creating a Newdee 2.0 agent tool plugin**: follow the complete 8-step process in **Part C**.
- **Debugging an invisible, policy-denied, or reload-lost tool plugin**: start with the **Troubleshooting** table.

> **Runtime Namespace Note**: Newdee preserves the underlying runtime identifiers (`qwenpaw.*` Python package, `qwenpaw_version` manifest field, `qwenpaw plugin install` CLI, and `window.QwenPaw` browser global) for full runtime compatibility. Keep those technical identifiers intact in code and `plugin.json`, while using **Newdee** in user-facing names and copy.

Keep this file as your working checklist and load reference files only when needed:

- `references/plugin-migration.txt`: 1.x → 2.0 migration reference (manifest tables, compatibility ranges, dual-version support, FAQ).
- `references/plugin-api.txt`: complete backend `PluginApi` and frontend extension (routes, sidebar, apps, hooks) signatures and examples.

---

## Part A: Migrating A 1.x Tool Plugin To 2.0

Track migration with this checklist:

```text
Migration progress:
- [ ] A1: plugin.json declares qwenpaw_version with an explicit max.
- [ ] A2: Every tool function has the @tool_descriptor decorator.
- [ ] A3: api.register_tool() passes enabled=True.
- [ ] A4: DEFAULT_REGISTRY registered for governance (type + python name mapping).
- [ ] A5: register_mode(AgentMode) registered for workspace ToolRegistry.
- [ ] A6: register_startup_hook(_inject_bootstrap) for zero-downtime reload survival.
- [ ] A7: agentscope 2.0 API changes checked (ImageBlock, register_prompt_section, etc.).
- [ ] A8: backend entry exports module-level `plugin = MyPlugin()`.
- [ ] Verify: plugin installation succeeds and server logs show no `is incompatible`.
- [ ] Verify: tool is visible to the agent on the first message after install.
- [ ] Verify: tool survives UI disable → enable cycle (zero-downtime reload).
```

### A1. Fix The Manifest Version Constraint

In 1.x, `min_version` was metadata only. In 2.0, the loader checks compatibility before importing the plugin. Incompatible plugins are recorded with `enabled=false`; `register()` never runs.

Compatibility uses a left-closed, right-open interval: `>=min, <max`. If `max` is omitted, it is derived from `min` as `{major}.{minor+1}.0`.

| 1.x manifest | 2.0 interpretation | Result on 2.0.x |
|---|---|---|
| `"min_version": "1.1.10"` without max | `>=1.1.10, <1.2.0` | Disabled as incompatible |

Add the structured `qwenpaw_version` field. It takes priority when both fields exist; 1.x ignores it.

```json
{
  "qwenpaw_version": { "min": "2.0.0", "max": "3.0.0" }
}
```

For one codebase supporting both versions, keep both fields:

```json
{
  "min_version": "1.1.10",
  "qwenpaw_version": { "min": "2.0.0", "max": "3.0.0" }
}
```

### A2. Add `@tool_descriptor` To Every Tool Function

2.0 built-in tools use `@tool_descriptor` to declare `ToolDescriptor` metadata. Plugin tools must do the same, or `bootstrap_plugins` will skip them.

```python
from qwenpaw.runtime.tool_registry import tool_descriptor

@tool_descriptor(name="my_tool", description="My tool description")
async def my_tool(param: str) -> ToolResponse:
    """Tool implementation."""
    ...
```

The decorator attaches a `_tool_descriptor` attribute to the function. `bootstrap_plugins` reads this attribute to register the tool into the workspace `ToolRegistry`.

Search before editing:

```bash
rg "^(async )?def " tools.py
```

### A3. Pass `enabled=True` To `register_tool`

```python
api.register_tool(
    tool_name="my_tool",
    tool_func=tool.my_tool,
    description="My tool description",
    icon="🔧",
    enabled=True,  # default is False -> tool goes to deny list
)
```

The `enabled` parameter defaults to `False`. `_resolve_config_gates` places `enabled=False` tools into the `denied` set; `ToolRegistry.filter` skips denied tools regardless of whether they are registered.

### A4. Register With Governance `DEFAULT_REGISTRY`

2.0 includes a governance layer that checks every tool call. Unregistered tools receive an immediate DENY in Phase 0 with `"Unregistered tool: Xxx"`. This is separate from workspace `ToolRegistry` — it is a security gate.

```python
from qwenpaw.governance.tool_registry import DEFAULT_REGISTRY

DEFAULT_REGISTRY.register("MyTool", "internal", "")           # A4a: type registration
DEFAULT_REGISTRY.register_python_name("my_tool", "MyTool")    # A4b: name mapping
```

| tool_type | Security policy | Use when |
|---|---|---|
| `internal` | Allow immediately, no scan | Internal data processing, subprocess calls |
| `network` | Network policy scan | HTTP requests, external API calls |
| `file` | Filesystem scan | File read/write |
| `shell` | Command injection detection + sandbox | Shell commands |

The third argument (`""`) is the target parameter name (e.g., `"query"`, `"url"`, `"file_path"`). Leave empty for tools without a single target.

`register_python_name` maps the Python function name to the policy name. Without it, governance auto-converts `snake_case` to `PascalCase`, but explicit mapping is safer.

### A5. Register `AgentMode` For Workspace `ToolRegistry`

The standard 2.0 API for packaging tools is `register_mode`. An `AgentMode` subclass declares its tools via `tools()`. During `setup(workspace)`, the framework registers them into `workspace.plugins.tool_registry`.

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

Why this is needed: `register_mode` registers a startup hook (`priority=70`) that runs `mode.setup(workspace)` on every existing workspace. Without it, tools only appear after a reload.

For multi-tool plugins, return all descriptors from `tools()`:

```python
class MyMode(AgentMode):
    name = "my-tool-mode"
    def tools(self):
        return list(descs)  # descs = [getattr(fn, "_tool_descriptor") for fn in funcs]
```

### A6. Inject Into Bootstrap For Reload Survival

Newdee performs zero-downtime agent reloads when agent configuration changes (e.g., enabling/disabling a tool in the UI). During reload, `reload_agent()` creates a new workspace and calls `bootstrap_plugins(builtin_tool_funcs=...)`. Only functions in `_bootstrap_kwargs["builtin_tool_funcs"]` are registered; `workspace_created_hook` and `register_runtime_hook` are not re-triggered.

Inject the plugin tool function into `_bootstrap_kwargs` so `bootstrap_plugins` registers it automatically on every workspace creation, including reloads, with zero delay:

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

For multi-tool plugins, inject all functions:

```python
_injected_funcs = [tool.search, tool.fetch, tool.analyze]

def _inject_bootstrap():
    ...
    for f in _injected_funcs:
        if f not in funcs:
            funcs.append(f)
```

### A7. Check agentscope 2.0 API Changes

| v1 | v2 |
|---|---|
| `from agentscope.message import ImageBlock` | `from agentscope.message import DataBlock, URLSource` |
| `ImageBlock(type="image", source={"type":"url","url":p})` | `DataBlock(source=URLSource(url=p))` |
| `register_prompt_section(name, provider)` | `register_prompt_section(name=, after=, provider=)` with keyword args |

Search before editing:

```bash
rg "ImageBlock|VideoBlock|register_prompt_section" .
```

### A8. Verify The Backend Entry

The backend entry module must export a module-level `plugin` instance:

```python
class MyPlugin:
    def register(self, api: PluginApi) -> None:
        ...

plugin = MyPlugin()
```

---

## Part B: Creating A Newdee 2.0 App / Frontend / Non-Tool Plugin

App plugins, frontend extensions, HTTP routers, middleware, hooks, and custom providers only need `plugin.json` + the relevant backend/frontend entry and API calls. They do not need `@tool_descriptor`, `DEFAULT_REGISTRY`, `register_mode`, or `bootstrap_inject`.

### Plugin Anatomy

```text
my-newdee-app/
|-- plugin.json
|-- plugin.py            # optional backend entry
|-- frontend/
|   `-- index.js         # optional frontend/app entry
|-- requirements.txt
`-- README.md
```

### B1. Manifest

```json
{
  "id": "my-newdee-app",
  "name": "My Newdee App",
  "version": "0.1.0",
  "type": "general",
  "description": "What this plugin or app does",
  "author": "Your Name",
  "entry": {
    "backend": "plugin.py",
    "frontend": "frontend/index.js"
  },
  "dependencies": [],
  "qwenpaw_version": { "min": "2.0.0", "max": "3.0.0" }
}
```

| Field | Guidance |
|---|---|
| `type` | `provider`, `middleware`, `hook`, `command`, `channel`, `frontend`, or `general` |
| `entry` | Declare `backend` and/or `frontend` as needed |
| `qwenpaw_version` | `>=min, <max`; set `max` explicitly |
| `meta` | Free-form metadata surfaced to frontend |

### B2. Backend Contract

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

### B3. API Selection Guide

| Need | API |
|---|---|
| Mount backend HTTP endpoints | `register_http_router` |
| Run lifecycle logic | `register_startup_hook`, `register_shutdown_hook`, `register_uninstall_hook` |
| Add frontend apps, routes, sidebar items, or chat cards | Frontend entry via `window.QwenPaw` (see `references/plugin-api.txt`) |
| Add an agent tool | `register_tool` (then complete Part C) |
| Add a custom LLM provider | `register_provider` |
| Install plugin skills | `register_skill_provider` |
| Inject prompt text | `register_prompt_section` |
| Add a slash command | `register_slash_command` |
| Wrap agent execution | `register_middleware` |
| Hook runtime request phases | `register_runtime_hook` |
| Package commands/tools/hooks/prompts | `register_mode` |
| Agent stop decision handler | `register_agent_stop_handler` |

Inside a tool function, read user config without carrying an `api` reference:

```python
from qwenpaw.plugins import get_tool_config

cfg = get_tool_config("my_tool")
```

---

## Part C: Creating A Newdee 2.0 Tool Plugin (Complete 8 Steps)

Tool plugins register agent-callable functions. All 8 steps below are mandatory; skipping any causes a specific failure (see Troubleshooting).

### Plugin Anatomy

```text
my-tool-plugin/
|-- plugin.json
|-- plugin.py            # entry point: all registrations
|-- tools.py             # tool function implementations
|-- requirements.txt
`-- README.md
```

### C1. Manifest

```json
{
  "id": "my-tool-plugin",
  "name": "My Tool Plugin",
  "version": "1.0.0",
  "type": "general",
  "description": "What it does",
  "author": "Your Name",
  "entry": { "backend": "plugin.py" },
  "dependencies": [],
  "qwenpaw_version": { "min": "2.0.0", "max": "3.0.0" },
  "meta": {
    "tools": [
      { "name": "my_tool", "description": "Tool description", "icon": "🔧", "requires_config": false }
    ]
  }
}
```

### C2. Tool Function Implementation

```python
# tools.py
import logging
from qwenpaw.runtime.tool_registry import tool_descriptor
from agentscope.tool import ToolResponse
from agentscope.message import TextBlock

logger = logging.getLogger(__name__)


@tool_descriptor(name="my_tool", description="My tool description")
async def my_tool(param: str) -> ToolResponse:
    """Tool implementation."""
    logger.info("my_tool called with param=%s", param)
    return ToolResponse(content=[TextBlock(type="text", text=f"Result: {param}")])
```

### C3–C8. Plugin Entry Point (Complete Template)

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
            logger.error("FATAL: no _tool_descriptor on my_tool — missing @tool_descriptor?")
            return

        # C3. Config layer — frontend tool management page
        api.register_tool(
            tool_name="my_tool",
            tool_func=tool_func,
            description=desc.description,
            icon="🔧",
            enabled=True,
        )

        # C4. Governance — allow tool calls through security layer
        DEFAULT_REGISTRY.register("MyTool", "internal", "")
        DEFAULT_REGISTRY.register_python_name("my_tool", "MyTool")

        # C5. ToolRegistry — register into workspace for agent visibility
        _mode_desc = desc

        class MyToolMode(AgentMode):
            name = "my-tool-mode"
            def tools(self):
                return [_mode_desc]

        api.register_mode(MyToolMode)

        # C6. Bootstrap injection — survive zero-downtime reload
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

### Multi-Tool Plugin Variant

```python
funcs = [tool.search, tool.fetch, tool.analyze]
descs = [getattr(f, "_tool_descriptor", None) for f in funcs]
descs = [d for d in descs if d is not None]

# C5: register all descriptors
class MyMultiMode(AgentMode):
    name = "my-multi-mode"
    def tools(self):
        return list(descs)

api.register_mode(MyMultiMode)

# C6: inject all functions
_injected_funcs = funcs

def _inject_bootstrap():
    ...
    for f in _injected_funcs:
        if f not in funcs:
            funcs.append(f)

api.register_startup_hook("bootstrap_inject_my_multi", _inject_bootstrap, priority=55)
```

---

## Considerations

### Tool Registration Layers

A 2.0 tool plugin must register the tool in four independent layers. Missing any layer causes a specific failure.

| Layer | API | Failure when missing |
|---|---|---|
| Config | `api.register_tool(enabled=True)` | Tool not shown in frontend management page |
| Governance | `DEFAULT_REGISTRY.register()` | Agent calls denied: `governance: 'Xxx' is denied by policy` |
| ToolRegistry | `api.register_mode(AgentMode)` | Agent cannot see tool on initial startup |
| Bootstrap | `register_startup_hook(_inject_bootstrap)` | Tool lost after zero-downtime reload |

### Zero-Downtime Reload

Newdee performs zero-downtime reloads when agent configuration changes (tool enable/disable in UI, governance approval, agent config modification). During reload:

1. `reload_agent()` creates a new workspace instance.
2. Old workspace is stopped; new workspace takes over.
3. `bootstrap_plugins(builtin_tool_funcs=...)` is called with the list from `workspace_registry._bootstrap_kwargs`.
4. `_fire_workspace_created_hooks()` is NOT called — `register_mode` and `register_runtime_hook` callbacks do not fire.
5. Only tools in `_bootstrap_kwargs["builtin_tool_funcs"]` are registered.

Injecting plugin functions into `_bootstrap_kwargs` (C6) is the only way to survive reload without modifying framework code.

### Hot Reload

Reinstall modified plugin code without restarting the service:

```bash
curl -s -X POST "http://127.0.0.1:22224/api/plugins/install" \
  -H "Content-Type: application/json" \
  -d '{"source": "/path/to/my-plugin", "force": true}'
```

Clean bytecode cache when Python code changes:

```bash
find plugins/ -type d -name __pycache__ -exec rm -rf {} +
```

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Plugin worked in 1.x but does nothing in 2.0 | Version constraint incompatible | Search logs for `is incompatible`; add `qwenpaw_version` |
| Agent cannot see tool at all (after install) | Missing `@tool_descriptor` or `register_mode` | Complete A2 and A5 |
| Agent saw tool once, now cannot see it | Zero-downtime reload wiped plugin tool from ToolRegistry | Complete A6 |
| `governance: 'Xxx' is denied by policy` | Tool not registered with `DEFAULT_REGISTRY` | Complete A4 |
| Tool enabled in UI but agent cannot see it | `enabled=False` passed to `register_tool` | Pass `enabled=True` (A3) |
| `ImportError: cannot import name 'ImageBlock'` | agentscope 2.0 removed ImageBlock/VideoBlock | Use `DataBlock + URLSource` (A7) |
| `TypeError: missing 1 required positional argument: 'after'` | `register_prompt_section` signature changed | Use keyword args with explicit `after=` (A7) |
| Plugin not shown in frontend plugin list | `qwenpaw_version.min` too old or mismatched `max` | Set `"min": "2.0.0"` with explicit `max` |
| `AttributeError: module must export 'plugin'` | Only a class is exported | Add `plugin = MyPlugin()` at module level |
| Slash command / mode not active immediately | Registration deferred to startup | Verify after startup hooks run |
