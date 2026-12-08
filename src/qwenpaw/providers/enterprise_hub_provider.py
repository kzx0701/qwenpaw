# -*- coding: utf-8 -*-
"""OpenAI-compatible provider backed by the Newdee Enterprise Hub gateway."""

from __future__ import annotations

from typing import Any, ClassVar, List

from .model_info import ModelInfo
from .openai_provider import OpenAIProvider


class EnterpriseHubProvider(OpenAIProvider):
    """OpenAI-compatible provider backed by the enterprise model gateway."""

    session_header_name: ClassVar[str] = "x-qwenpaw-session"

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
