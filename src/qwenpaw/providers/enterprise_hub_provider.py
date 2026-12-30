# -*- coding: utf-8 -*-
"""OpenAI-compatible provider backed by the Newdee Enterprise Hub gateway."""

from __future__ import annotations

from typing import Any, ClassVar, List

from .model_info import ModelInfo
from .openai_provider import OpenAIProvider


class EnterpriseHubProvider(OpenAIProvider):
    """OpenAI-compatible provider backed by the enterprise model gateway."""

    session_header_name: ClassVar[str] = "x-qwenpaw-session"

    def thinking_control(self, model_id: str):
        """Hub cards describe upstream controls, independent of our chat bridge."""
        info = self.get_model_info(model_id)
        if info and info.thinking_control:
            return info.thinking_control.model_copy(deep=True)
        return super().thinking_control(model_id)

    def prepare_request(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        result = super().prepare_request(*args, **kwargs)
        from ..services.enterprise_hub import current_scope

        scope = current_scope.get()
        if scope:
            headers = dict(result.get("extra_headers") or {})
            for suffix, key in (
                ("Conversation", "conversation_key"),
                ("Turn", "turn_id"),
                ("Root-Conversation", "conversation_key"),
                ("Root-Turn", "turn_id"),
            ):
                headers[f"X-QwenPaw-{suffix}"] = scope[key]
            result["extra_headers"] = headers
            scope["calls"].append({"provider_id": self.id})
        return result

    @classmethod
    def get_default_models(cls) -> List[ModelInfo]:
        return []
