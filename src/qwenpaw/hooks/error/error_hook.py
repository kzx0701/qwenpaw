# -*- coding: utf-8 -*-
"""Error handling hooks.

Exception normalization, error dump, and cancel cleanup as ON_ERROR hooks.
"""

from __future__ import annotations

import logging

from ..base import LifecycleHook
from ...runtime.hooks import HookContext, HookResult
from ...runtime.phases import Phase

logger = logging.getLogger(__name__)


def _resolve_error_metadata(
    exc: Exception,
    normalized: Exception,
) -> dict[str, object]:
    """Derive stable user-facing error classification metadata."""
    from ...exceptions import (
        ConfigurationException,
        ModelContextLengthExceededException,
        ModelNotFoundException,
        ModelQuotaExceededException,
        ModelTimeoutException,
        RateLimitExceededException,
        UnauthorizedModelAccessException,
    )
    from ...providers.model_error_policy import classify_model_error

    if isinstance(normalized, ConfigurationException):
        return {"kind": "auth_error", "retryable": False}
    if isinstance(normalized, ModelQuotaExceededException):
        return {"kind": "quota_exceeded", "retryable": False}
    if isinstance(normalized, UnauthorizedModelAccessException):
        return {"kind": "auth_error", "retryable": False}
    if isinstance(normalized, ModelContextLengthExceededException):
        return {"kind": "context_overflow", "retryable": False}
    if isinstance(normalized, RateLimitExceededException):
        return {"kind": "rate_limited", "retryable": True}
    if isinstance(normalized, ModelTimeoutException):
        return {"kind": "network_timeout", "retryable": True}
    if isinstance(normalized, ModelNotFoundException):
        return {"kind": "auth_error", "retryable": False}

    decision = classify_model_error(exc)
    if decision.kind == "authentication":
        return {"kind": "auth_error", "retryable": False}
    if decision.kind == "model_not_found":
        return {"kind": "auth_error", "retryable": False}
    if decision.kind == "rate_limited":
        return {"kind": "rate_limited", "retryable": True}
    if decision.kind == "request_body_overflow":
        return {"kind": "payload_too_large", "retryable": False}
    if decision.kind == "context_overflow":
        return {"kind": "context_overflow", "retryable": False}
    if decision.kind == "content_safety":
        return {"kind": "content_safety", "retryable": False}
    if decision.kind == "transient":
        if isinstance(exc, TimeoutError) or "timeout" in str(exc).lower():
            return {"kind": "network_timeout", "retryable": True}
        return {"kind": "service_busy", "retryable": True}

    return {"kind": "unknown", "retryable": decision.retryable}


class ErrorNormalizeHook(LifecycleHook):
    """Normalize provider-specific exceptions into user-readable messages."""

    phase = Phase.ON_ERROR
    name = "error_normalize"
    priority = 10

    async def run(self, ctx: HookContext) -> HookResult:
        exc = ctx.error
        if exc is None:
            return HookResult()

        from ...exceptions import convert_model_exception

        model_name: str | None = None
        try:
            if ctx.agent is not None:
                _m = getattr(ctx.agent, "model", None)
                if _m is not None:
                    model_name = (
                        getattr(_m, "model_name", None)
                        or getattr(_m, "model", None)
                        or getattr(_m, "name", None)
                    )
        except Exception:
            pass

        if not isinstance(exc, Exception):
            return HookResult()

        normalized = convert_model_exception(exc, model_name=model_name)
        error_text = normalized.message or str(exc) or exc.__class__.__name__
        error_meta = _resolve_error_metadata(exc, normalized)

        try:
            from ...app.chats.query_error_dump import write_query_error_dump

            dump_path = write_query_error_dump(
                ctx.request,
                exc,
                {"agent": ctx.agent},
            )
            if dump_path:
                error_meta["dump_path"] = str(dump_path)
                logger.info("error_normalize: dump written to %s", dump_path)
        except Exception:
            logger.debug(
                "error_normalize: write_query_error_dump failed",
                exc_info=True,
            )

        ctx.extras["_error_text"] = error_text
        ctx.extras["_error_code"] = (
            getattr(normalized, "error_code", None)
            or normalized.__class__.__name__
        )
        ctx.extras["_error_meta"] = error_meta
        return HookResult()


class CancelCleanupHook(LifecycleHook):
    """Clean up pending approvals and interrupt agent on cancellation."""

    phase = Phase.ON_ERROR
    name = "cancel_cleanup"
    priority = 20

    async def run(self, ctx: HookContext) -> HookResult:
        import asyncio

        exc = ctx.error
        if not isinstance(exc, (asyncio.CancelledError, KeyboardInterrupt)):
            return HookResult()

        # Surface WHY the session was cancelled (user stop / tool timeout
        # cascade / agent decision / shutdown). The reason travels in
        # ``CancelledError.args`` via ``Task.cancel(reason)``; without it
        # operators cannot tell framework reclaim from user intent (GH-8252).
        from ...tool_calls import cancellation_reason

        logger.info(
            "cancel_cleanup: cancelled (session=%s reason=%s): %s",
            ctx.session_id,
            cancellation_reason(exc) or "unknown",
            type(exc).__name__,
        )

        try:
            from ...app.approvals import get_approval_service

            svc = get_approval_service()
            await svc.cancel_all_pending_by_root_session(
                ctx.root_session_id or ctx.session_id,
            )
        except Exception:
            logger.debug(
                "cancel_cleanup: approval cleanup failed",
                exc_info=True,
            )

        if ctx.agent is not None:
            interrupt_fn = getattr(ctx.agent, "interrupt", None)
            if interrupt_fn is not None:
                try:
                    interrupt_fn()
                except Exception:
                    pass

        return HookResult()


__all__ = ["ErrorNormalizeHook", "CancelCleanupHook"]
