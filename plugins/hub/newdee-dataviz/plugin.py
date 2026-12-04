# -*- coding: utf-8 -*-
"""Request-scoped DataViz instructions for capable Console clients."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from agentscope.middleware import MiddlewareBase


class DatavizMiddleware(MiddlewareBase):
    """Append DataViz rendering instructions without mutating agent config."""

    def __init__(self, prompt: str) -> None:
        self.prompt = prompt

    async def on_system_prompt(
        self,
        _agent: Any,
        current_prompt: str,
    ) -> str:
        base = current_prompt or ""
        if self.prompt in base:
            return base
        return f"{base.rstrip()}\n\n{self.prompt}".strip()


def _should_attach(ctx: Any) -> bool:
    """Attach only to primary Console sessions advertising dataviz v1."""
    root_session = getattr(ctx, "root_session_id", None)
    if root_session and root_session != getattr(ctx, "session_id", None):
        return False

    request = getattr(ctx, "request", None)
    if getattr(request, "channel", None) != "console":
        return False

    context = getattr(request, "request_context", None)
    if not isinstance(context, dict):
        return False

    capabilities = context.get("ui_capabilities")
    if not isinstance(capabilities, dict) or capabilities.get("dataviz") != "v1":
        return False

    if (
        context.get("source")
        in {"cron", "heartbeat", "portability_adaptation", "subagent"}
        or context.get("subagent_allowed_tools") is not None
    ):
        return False

    return True


class NewdeeDatavizPlugin:
    """Data visualization plugin registering request-scoped prompt middleware."""

    plugin_id = "newdee-dataviz"

    def register(self, api: Any) -> None:
        """Load prompt spec and register Console-only middleware."""
        prompt_path = Path(__file__).parent / "system-prompt.txt"
        prompt = prompt_path.read_text(encoding="utf-8").strip()
        if not prompt:
            raise ValueError("newdee-dataviz system-prompt.txt is empty")

        def factory(ctx: Any, _agent_config: Any) -> DatavizMiddleware | None:
            if not _should_attach(ctx):
                return None
            return DatavizMiddleware(prompt)

        api.register_middleware(factory)


plugin = NewdeeDatavizPlugin()
