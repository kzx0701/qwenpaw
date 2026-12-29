// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getTurnScope: vi.fn(),
  getConversationUsage: vi.fn(),
  listProviders: vi.fn(),
  getSelectedAgentId: vi.fn(() => "default"),
  getCurrentSessionId: vi.fn(() => "sess-1"),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "zh-CN" },
  }),
}));

vi.mock("../../api/modules/enterpriseHub", () => ({
  enterpriseHubApi: {
    getTurnScope: mocks.getTurnScope,
    getConversationUsage: mocks.getConversationUsage,
  },
}));

vi.mock("../../api/modules/provider", () => ({
  providerApi: {
    listProviders: mocks.listProviders,
  },
}));

vi.mock("../../plugins/hostSdk/hooks", () => ({
  getSelectedAgentId: mocks.getSelectedAgentId,
  getCurrentSessionId: mocks.getCurrentSessionId,
}));

import { HubModeContext } from "../../contexts/HubModeContext";
import {
  clearTurnCreditsModelCache,
  EnterpriseTurnCredits,
} from "./TurnCredits";
import { attachEnterpriseSubmission } from "./turnAttribution";

describe("EnterpriseTurnCredits", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    clearTurnCreditsModelCache();
    mocks.getTurnScope.mockReset();
    mocks.getConversationUsage.mockReset();
    mocks.listProviders.mockReset();
    mocks.listProviders.mockResolvedValue([]);
    mocks.getSelectedAgentId.mockReturnValue("default");
    mocks.getCurrentSessionId.mockReturnValue("sess-1");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders settled credits from persisted response accounting without polling turn-scope", async () => {
    mocks.getConversationUsage.mockResolvedValueOnce({
      requests: 1,
      pending_requests: 0,
      credits: { charged: "0.170000" },
    });

    render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          data={{
            id: "reloaded-msg-1",
            status: "completed",
            usage: {
              total_tokens: 120,
              accounting: {
                schema_version: 2,
                conversation_key: "conv-1",
                turn_id: "turn-1",
                hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
              },
            },
          }}
        />
      </HubModeContext.Provider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(mocks.getTurnScope).not.toHaveBeenCalled();
    expect(screen.getByText("0.17")).toBeTruthy();
    expect(screen.getByText("积分")).toBeTruthy();

    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("积分计费明细")).toBeTruthy();
    expect(screen.getByText("已结算")).toBeTruthy();
    expect(screen.queryByText("对账进度")).toBeNull();
  });

  it("hides credits pill when no enterprise provider call happened", async () => {
    attachEnterpriseSubmission({ session_id: "sess-1" }, "default");
    mocks.getTurnScope.mockResolvedValue({
      schema_version: 2,
      conversation_key: "conv-1",
      turn_id: "turn-local",
      hub_bindings: [],
      running_calls: 0,
      running_turns: 0,
      calls: [],
    });

    const { container } = render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          isLast
          data={{ id: "resp-local", status: "completed" }}
        />
      </HubModeContext.Provider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toBe("");
    expect(mocks.getConversationUsage).not.toHaveBeenCalled();
  });

  it("keeps live charged amount across long turns without flashing back to dash", async () => {
    attachEnterpriseSubmission({ session_id: "sess-1" }, "default");
    mocks.getTurnScope.mockResolvedValue({
      schema_version: 2,
      conversation_key: "conv-1",
      turn_id: "turn-long",
      hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
      running_calls: 0,
      running_turns: 1,
      calls: [{ provider_id: "newdee-enterprise-hub" }],
    });
    mocks.getConversationUsage.mockResolvedValue({
      requests: 1,
      pending_requests: 0,
      credits: { charged: "0.170000" },
    });

    const { rerender } = render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          isLast
          data={{ id: "resp-long", status: "in_progress" }}
        />
      </HubModeContext.Provider>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("0.17")).toBeTruthy();
    expect(screen.getByText("积分")).toBeTruthy();
    expect(screen.queryByText("· 结算中")).toBeNull();
    expect(
      document.querySelector('[data-status="settling"]'),
    ).not.toBeNull();

    // Simulate >30s active turn before completion.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(32_000);
    });
    expect(screen.getByText("0.17")).toBeTruthy();

    mocks.getTurnScope.mockResolvedValue({
      schema_version: 2,
      conversation_key: "conv-1",
      turn_id: "turn-long",
      hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
      running_calls: 0,
      running_turns: 0,
      calls: [{ provider_id: "newdee-enterprise-hub" }],
    });

    rerender(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          isLast
          data={{ id: "resp-long", status: "completed" }}
        />
      </HubModeContext.Provider>,
    );

    // Charged amount remains visible while settling finishes.
    expect(screen.getByText("0.17")).toBeTruthy();

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("0.17")).toBeTruthy();
    expect(
      document.querySelector('[data-status="settled"]'),
    ).not.toBeNull();
  });

  it("exposes delayed refresh fallback after settlement polling budget expires", async () => {
    mocks.getConversationUsage.mockResolvedValue({
      requests: 1,
      pending_requests: 1,
      credits: { charged: "0.250000" },
    });

    render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          data={{
            id: "resp-delayed",
            status: "completed",
            usage: {
              total_tokens: 120,
              accounting: {
                schema_version: 2,
                conversation_key: "conv-2",
                turn_id: "turn-2",
                hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
              },
            },
          }}
        />
      </HubModeContext.Provider>,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(
      document.querySelector('[data-status="settling"]'),
    ).not.toBeNull();
    expect(screen.queryByText("· 结算中")).toBeNull();

    // Advance past 15 * 2000ms post-turn settlement attempts.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(32_000);
    });

    expect(screen.getByText("0.25")).toBeTruthy();
    expect(screen.getByText("· 待确认")).toBeTruthy();

    mocks.getConversationUsage.mockResolvedValueOnce({
      requests: 1,
      pending_requests: 0,
      credits: { charged: "0.250000" },
    });

    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByText("· 待确认")).toBeNull();
  });

  it("restores settled credits instantly across chat reloads with randomized card ids", async () => {
    mocks.getConversationUsage.mockResolvedValueOnce({
      requests: 1,
      pending_requests: 0,
      credits: { charged: "0.080000" },
    });

    const accounting = {
      schema_version: 2,
      conversation_key: "conv-reload",
      turn_id: "turn-reload",
      hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
    };

    const first = render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          data={{
            id: "resp-initial",
            status: "completed",
            usage: { total_tokens: 100, accounting },
          }}
        />
      </HubModeContext.Provider>,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText("0.08")).toBeTruthy();
    expect(screen.getByText("积分")).toBeTruthy();
    first.unmount();

    mocks.getConversationUsage.mockClear();

    render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          data={{
            id: "response_new_random_id",
            status: "completed",
            usage: { total_tokens: 100, accounting },
          }}
        />
      </HubModeContext.Provider>,
    );

    expect(screen.getByText("0.08")).toBeTruthy();
    expect(screen.getByText("积分")).toBeTruthy();
    expect(mocks.getConversationUsage).not.toHaveBeenCalled();
  });

  it("omits noisy 0.00 during initial settling before non-zero charge arrives", async () => {
    attachEnterpriseSubmission({ session_id: "sess-1" }, "default");
    mocks.getTurnScope.mockResolvedValue({
      schema_version: 2,
      conversation_key: "conv-zero",
      turn_id: "turn-zero",
      hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
      running_calls: 1,
      running_turns: 1,
      calls: [{ provider_id: "newdee-enterprise-hub" }],
    });
    mocks.getConversationUsage.mockResolvedValue({
      requests: 1,
      pending_requests: 1,
      credits: { charged: "0.000000" },
    });

    render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          isLast
          data={{ id: "resp-zero", status: "in_progress" }}
        />
      </HubModeContext.Provider>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByText("核算中")).toBeTruthy();
    expect(screen.queryByText("0.00")).toBeNull();
  });

  it("resolves model ID to human-readable model name inside details popover", async () => {
    mocks.getConversationUsage.mockResolvedValueOnce({
      requests: 4,
      pending_requests: 0,
      credits: { charged: "0.090000" },
    });
    mocks.listProviders.mockResolvedValueOnce([
      {
        id: "newdee-enterprise-hub",
        models: [{ id: "6a89d47650974aab984cbe12", name: "qwen3.8-max" }],
        extra_models: [],
      },
    ]);

    render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          data={{
            id: "resp-model",
            status: "completed",
            usage: {
              provider_id: "newdee-enterprise-hub",
              model_name: "6a89d47650974aab984cbe12",
              prompt_tokens: 152051,
              completion_tokens: 3150,
              accounting: {
                schema_version: 2,
                conversation_key: "conv-m",
                turn_id: "turn-m",
                hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
              },
            },
          }}
        />
      </HubModeContext.Provider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole("button"));
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText("积分计费明细")).toBeTruthy();
    expect(screen.getByText("qwen3.8-max")).toBeTruthy();
    expect(screen.queryByText("6a89d47650974aab984cbe12")).toBeNull();
    expect(screen.getByText("152,051 输入 · 3,150 输出")).toBeTruthy();
    expect(screen.getByText("4 次")).toBeTruthy();
  });

  it("closes open details popover when ancestor scroll container scrolls", async () => {
    mocks.getConversationUsage.mockResolvedValueOnce({
      requests: 1,
      pending_requests: 0,
      credits: { charged: "0.090000" },
    });

    const { container } = render(
      <div data-testid="scroll-container" style={{ overflowY: "auto" }}>
        <HubModeContext.Provider value={false}>
          <EnterpriseTurnCredits
            data={{
              id: "resp-scroll",
              status: "completed",
              usage: {
                total_tokens: 100,
                accounting: {
                  schema_version: 2,
                  conversation_key: "conv-scroll",
                  turn_id: "turn-scroll",
                  hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
                },
              },
            }}
          />
        </HubModeContext.Provider>
      </div>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    const trigger = screen.getByRole("button", { name: /0\.09/ });
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    const scroller = container.querySelector(
      '[data-testid="scroll-container"]',
    ) as HTMLElement;
    await act(async () => {
      fireEvent.scroll(scroller);
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("hides metering pill and skips polling when a model call fails with no output", async () => {
    attachEnterpriseSubmission({ session_id: "sess-1" }, "default");
    mocks.getTurnScope.mockResolvedValue({
      schema_version: 2,
      conversation_key: "conv-fail",
      turn_id: "turn-fail",
      hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
      running_calls: 0,
      running_turns: 0,
      calls: [{ provider_id: "newdee-enterprise-hub" }],
    });

    const { container } = render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          isLast
          data={{
            id: "resp-fail",
            status: "failed",
            error: { code: "UnprocessableEntityError", message: "Error 422" },
            output: [],
          }}
        />
      </HubModeContext.Provider>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toBe("");
    expect(screen.queryByText("核算中")).toBeNull();
    expect(mocks.getTurnScope).not.toHaveBeenCalled();
    expect(mocks.getConversationUsage).not.toHaveBeenCalled();
  });

  it("clears metering pill immediately when an in-progress turn transitions to failed", async () => {
    attachEnterpriseSubmission({ session_id: "sess-1" }, "default");
    mocks.getTurnScope.mockResolvedValue({
      schema_version: 2,
      conversation_key: "conv-fail-live",
      turn_id: "turn-fail-live",
      hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
      running_calls: 1,
      running_turns: 1,
      calls: [{ provider_id: "newdee-enterprise-hub" }],
    });
    mocks.getConversationUsage.mockResolvedValue({
      requests: 0,
      pending_requests: 0,
      credits: { charged: "0.000000" },
    });

    const { container, rerender } = render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          isLast
          data={{ id: "resp-fail-live", status: "in_progress" }}
        />
      </HubModeContext.Provider>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("核算中")).toBeTruthy();

    rerender(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          isLast
          data={{
            id: "resp-fail-live",
            status: "failed",
            error: { code: "UnprocessableEntityError", message: "Error 422" },
            output: [],
          }}
        />
      </HubModeContext.Provider>,
    );

    expect(container.textContent).toBe("");
    expect(screen.queryByText("核算中")).toBeNull();

    mocks.getConversationUsage.mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(mocks.getConversationUsage).not.toHaveBeenCalled();
  });

  it("never shows metering on a partially failed turn, displaying credits only if positive charge settled", async () => {
    let resolveUsage!: (value: {
      requests: number;
      pending_requests: number;
      credits: { charged: string };
    }) => void;
    mocks.getConversationUsage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUsage = resolve;
        }),
    );

    const { container } = render(
      <HubModeContext.Provider value={false}>
        <EnterpriseTurnCredits
          data={{
            id: "resp-partial-fail",
            status: "failed",
            error: { code: "APIConnectionError", message: "dropped" },
            output: [{ type: "message", role: "assistant" }],
            usage: {
              total_tokens: 320,
              accounting: {
                schema_version: 2,
                conversation_key: "conv-partial",
                turn_id: "turn-partial",
                hub_bindings: [{ hub_id: "hub-1", user_id: "user-1" }],
              },
            },
          }}
        />
      </HubModeContext.Provider>,
    );

    // While waiting for settlement on a failed turn, never show 核算中.
    expect(container.textContent).toBe("");
    expect(screen.queryByText("核算中")).toBeNull();

    await act(async () => {
      resolveUsage({
        requests: 1,
        pending_requests: 0,
        credits: { charged: "0.170000" },
      });
      await Promise.resolve();
    });

    expect(screen.getByText("0.17")).toBeTruthy();
    expect(screen.getByText("积分")).toBeTruthy();
  });
});
