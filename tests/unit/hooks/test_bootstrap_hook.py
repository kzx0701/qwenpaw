# -*- coding: utf-8 -*-
"""Tests for runtime BootstrapHook synthetic guidance injection."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
from agentscope.message import Msg, TextBlock

from qwenpaw.agents.utils.message_request_normalizer import (
    normalize_messages_for_model_request,
)
from qwenpaw.app.chats.utils import agentscope_msg_to_message
from qwenpaw.constant import (
    BOOTSTRAP_GUIDANCE_MESSAGE_TAG,
    QWENPAW_MESSAGE_TAG_KEY,
)
from qwenpaw.hooks.bootstrap.bootstrap_hook import BootstrapHook
from qwenpaw.runtime.hooks import HookContext


def _build_ctx(workspace: Path, input_msgs: list[Msg], language: str = "zh"):
    return HookContext(
        request=SimpleNamespace(),
        session_id="s1",
        agent_id="default",
        root_session_id="s1",
        root_agent_id="default",
        workspace_dir=workspace,
        workspace=None,
        app_services=None,
        input_msgs=input_msgs,
        agent_config=SimpleNamespace(language=language),
    )


@pytest.mark.asyncio
async def test_bootstrap_hook_inserts_synthetic_msg_without_mutating_user_text(
    tmp_path: Path,
) -> None:
    (tmp_path / "BOOTSTRAP.md").write_text("# Bootstrap", encoding="utf-8")
    user_msg = Msg(
        name="user",
        role="user",
        content=[TextBlock(type="text", text="你是谁")],
    )
    ctx = _build_ctx(tmp_path, [user_msg], language="zh")

    await BootstrapHook().run(ctx)

    assert len(ctx.input_msgs) == 2
    guidance_msg, kept_user_msg = ctx.input_msgs
    assert kept_user_msg is user_msg
    assert kept_user_msg.get_text_content() == "你是谁"
    assert guidance_msg.role == "user"
    assert (
        guidance_msg.metadata[QWENPAW_MESSAGE_TAG_KEY]
        == BOOTSTRAP_GUIDANCE_MESSAGE_TAG
    )
    assert "引导模式" in (guidance_msg.get_text_content() or "")
    assert (tmp_path / ".bootstrap_completed").exists()

    # History conversion hides the synthetic guidance and keeps user input clean.
    rendered = agentscope_msg_to_message(ctx.input_msgs)
    assert len(rendered) == 1
    assert "".join(part.text for part in rendered[0].content) == "你是谁"

    # Model request normalization collapses consecutive user messages into one turn.
    normalized = normalize_messages_for_model_request(
        ctx.input_msgs,
        supports_multimodal=False,
    )
    assert len(normalized) == 1
    merged_text = normalized[0].get_text_content() or ""
    assert "引导模式" in merged_text
    assert "你是谁" in merged_text


@pytest.mark.asyncio
async def test_bootstrap_hook_skips_when_no_user_message(
    tmp_path: Path,
) -> None:
    (tmp_path / "BOOTSTRAP.md").write_text("# Bootstrap", encoding="utf-8")
    sys_msg = Msg(
        name="system",
        role="system",
        content=[TextBlock(type="text", text="sys")],
    )
    ctx = _build_ctx(tmp_path, [sys_msg])

    await BootstrapHook().run(ctx)

    assert len(ctx.input_msgs) == 1
    assert not (tmp_path / ".bootstrap_completed").exists()
