// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { renderWithProviders } from "@/test/common_setup";
import type { ExtendedChatSession } from "./useSidebarSessionListData";

const mocks = vi.hoisted(() => ({
  selectedAgent: "default",
  activeAgent: "default",
  agents: [
    {
      id: "default",
      name: "Default Agent",
      enabled: true,
      startup_status: "running",
    },
    {
      id: "coder",
      name: "Code Expert",
      enabled: true,
      pinned: true,
      startup_status: "running",
    },
    {
      id: "analyst",
      name: "Data Analyst",
      enabled: true,
      startup_status: "running",
    },
    {
      id: "disabled-agent",
      name: "Disabled Bot",
      enabled: false,
      startup_status: "stopped",
    },
  ],
  sessions: [] as ExtendedChatSession[],
  loading: false,
  setSelectedAgent: vi.fn((id: string) => {
    mocks.selectedAgent = id;
  }),
  refreshAgents: vi.fn().mockResolvedValue(undefined),
  finishSessionSwitch: vi.fn(),
  isSessionSwitching: false,
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
    i18n: { language: "zh", resolvedLanguage: "zh" },
  }),
}));

vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => true,
}));

vi.mock("../stores/agentStore", () => ({
  useAgentStore: () => ({
    selectedAgent: mocks.selectedAgent,
    activeAgent: mocks.activeAgent,
    agents: mocks.agents,
    setSelectedAgent: mocks.setSelectedAgent,
    refreshAgents: mocks.refreshAgents,
  }),
}));

vi.mock("../stores/sessionListStore", () => ({
  useSessionListStore: (
    selector: (s: {
      sessions: ExtendedChatSession[];
      loading: boolean;
    }) => unknown,
  ) => selector({ sessions: mocks.sessions, loading: mocks.loading }),
  syncSessionsGlobal: vi.fn(),
}));

vi.mock("../hooks/useChatGroups", () => ({
  useChatGroups: () => ({
    groups: [
      {
        id: "default",
        name: "Uncategorized",
        order: 0,
        kind: "default",
        pinned: false,
      },
    ],
  }),
}));

vi.mock("../hooks/useSessionAttention", () => ({
  useSessionAttention: () => new Set<string>(),
}));

vi.mock("../hooks/useAppMessage", () => ({
  useAppMessage: () => ({
    message: {
      success: vi.fn(),
      error: vi.fn(),
      warning: vi.fn(),
      info: vi.fn(),
    },
  }),
}));

vi.mock("../pages/Chat/sessionApi", () => ({
  default: {
    get isSessionSwitching() {
      return mocks.isSessionSwitching;
    },
    finishSessionSwitch: () => mocks.finishSessionSwitch(),
    getActiveOwner: () => ({}),
    isActiveOwner: () => true,
    getSessionList: () => Promise.resolve(mocks.sessions),
    getSessionIdentity: () => ({}),
    markRouteRemoved: vi.fn(),
    markCurrentRouteRemoved: vi.fn(),
  },
}));

import SidebarAgentAccordion from "./SidebarAgentAccordion";

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="probe-path">{location.pathname}</div>;
}

function makeSessions(count: number): ExtendedChatSession[] {
  const base = Date.now();
  return Array.from({ length: count }, (_, idx) => ({
    id: `sess-${idx + 1}`,
    realId: `sess-${idx + 1}`,
    name: `会话 ${idx + 1}`,
    messages: [],
    updatedAt: new Date(base - idx * 60_000).toISOString(),
    status: "idle",
  }));
}

describe("SidebarAgentAccordion", () => {
  beforeEach(() => {
    mocks.selectedAgent = "default";
    mocks.sessions = makeSessions(3);
    mocks.loading = false;
    mocks.isSessionSwitching = false;
    mocks.setSelectedAgent.mockClear();
    mocks.refreshAgents.mockClear();
    mocks.finishSessionSwitch.mockClear();
  });

  it("renders enabled agents in pinned order and excludes disabled agents", () => {
    renderWithProviders(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
      { initialEntries: ["/chat/sess-1"] },
    );

    expect(mocks.refreshAgents).toHaveBeenCalledOnce();
    expect(screen.queryByText("Disabled Bot")).not.toBeInTheDocument();

    const agentButtons = [
      screen.getByRole("button", {
        name: /^(Default Agent|agent\.[a-zA-Z]+|默认智能体)$/,
      }),
      screen.getByRole("button", { name: "Code Expert" }),
      screen.getByRole("button", { name: "Data Analyst" }),
    ];
    expect(agentButtons[0]).toHaveAttribute("aria-expanded", "true");
    expect(agentButtons[1]).toHaveAttribute("aria-expanded", "false");
    expect(agentButtons[2]).toHaveAttribute("aria-expanded", "false");
  });

  it("collapses the current agent visually on click and switches active agent exclusively when clicking another", () => {
    const view = renderWithProviders(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
      { initialEntries: ["/chat/sess-1"] },
    );

    expect(screen.getByText("会话 1")).toBeInTheDocument();

    // Clicking the already-expanded agent folds its session list without switching selectedAgent
    const defaultBtn = screen.getByRole("button", {
      name: /^(Default Agent|agent\.[a-zA-Z]+|默认智能体)$/,
    });
    fireEvent.click(defaultBtn);
    expect(mocks.setSelectedAgent).not.toHaveBeenCalled();
    expect(defaultBtn).toHaveAttribute("aria-expanded", "false");

    // Clicking another agent selects it and collapses others
    const coderBtn = screen.getByRole("button", { name: "Code Expert" });
    fireEvent.click(coderBtn);
    expect(mocks.setSelectedAgent).toHaveBeenCalledWith("coder");

    view.rerender(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: "Code Expert" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(
      screen.getByRole("button", {
        name: /^(Default Agent|agent\.[a-zA-Z]+|默认智能体)$/,
      }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("caps visible sessions at 8 with Show More and auto-reveals deep active sessions", () => {
    mocks.sessions = makeSessions(11);
    const view = renderWithProviders(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
      { initialEntries: ["/chat/sess-1"] },
    );

    expect(screen.getByText("会话 8")).toBeInTheDocument();
    expect(screen.queryByText("会话 9")).not.toBeInTheDocument();

    const moreBtn = screen.getByRole("button", { name: "查看更多 (3)" });
    fireEvent.click(moreBtn);
    expect(screen.getByText("会话 11")).toBeInTheDocument();

    const collapseBtn = screen.getByRole("button", { name: "收起部分" });
    fireEvent.click(collapseBtn);
    expect(screen.queryByText("会话 11")).not.toBeInTheDocument();

    view.unmount();

    // Deep active session (sess-10) should auto-expand so active item is never hidden
    renderWithProviders(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
      { initialEntries: ["/chat/sess-10"] },
    );
    expect(screen.getByText("会话 10")).toBeInTheDocument();
  });

  it("toggles inline search, filters conversations, and closes on Escape", async () => {
    renderWithProviders(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
      { initialEntries: ["/chat"] },
    );

    const searchBtn = screen.getByRole("button", { name: "搜索对话" });
    expect(searchBtn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(searchBtn);
    expect(searchBtn).toHaveAttribute("aria-expanded", "true");

    const input = screen.getByPlaceholderText("搜索对话...");
    fireEvent.change(input, { target: { value: "会话 2" } });
    expect(screen.getByText("会话 2")).toBeInTheDocument();
    expect(screen.queryByText("会话 1")).not.toBeInTheDocument();

    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => {
      expect(searchBtn).toHaveAttribute("aria-expanded", "false");
    });
    expect(screen.getByText("会话 1")).toBeInTheDocument();
  });

  it("supports quick new task inside an agent and navigating to agent management", () => {
    const onNewChat = vi.fn();
    renderWithProviders(
      <>
        <SidebarAgentAccordion onNewChat={onNewChat} onSessionClick={vi.fn()} />
        <LocationProbe />
      </>,
      { initialEntries: ["/files"] },
    );

    // Quick new on currently selected agent delegates to onNewChat
    fireEvent.click(
      screen.getAllByRole("button", {
        name: /在 .* 下新建任务/,
      })[0],
    );
    expect(onNewChat).toHaveBeenCalledOnce();

    // Quick new on another agent switches agent and navigates to /chat
    fireEvent.click(
      screen.getByRole("button", {
        name: "在 Code Expert 下新建任务",
      }),
    );
    expect(mocks.setSelectedAgent).toHaveBeenCalledWith("coder");
    expect(screen.getByTestId("probe-path")).toHaveTextContent("/chat");

    // Manage agents button navigates to /agents
    fireEvent.click(screen.getByRole("button", { name: "智能体管理" }));
    expect(screen.getByTestId("probe-path")).toHaveTextContent("/agents");
  });

  it("defers expanding an uncached agent until loading finishes, and expands cached agents immediately", async () => {
    mocks.loading = true;
    mocks.sessions = [];
    const view = renderWithProviders(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
      { initialEntries: ["/chat"] },
    );

    // Uncached + loading: do not show empty/loading placeholder box before data arrives
    expect(screen.queryByText("暂无对话")).not.toBeInTheDocument();

    // Once loaded, sessions expand cleanly
    mocks.loading = false;
    mocks.sessions = makeSessions(2);
    view.rerender(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
    );
    expect(screen.getByText("会话 1")).toBeInTheDocument();
    expect(screen.getByText("会话 2")).toBeInTheDocument();

    // Switch to another agent: mirror sessionListStore synchronously clearing & setting loading=true
    mocks.loading = true;
    mocks.sessions = [];
    fireEvent.click(screen.getByRole("button", { name: "Code Expert" }));
    view.rerender(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
    );
    await waitFor(() => {
      // Previous agent stays mounted in collapsed inert container for smooth CSS collapse
      expect(
        screen.getByText("会话 1").closest('[aria-hidden="true"]'),
      ).toBeTruthy();
    });
    expect(screen.queryByText("暂无对话")).not.toBeInTheDocument();

    // Switch back to default agent while loading -> cached sessions expand immediately without waiting
    fireEvent.click(
      screen.getByRole("button", {
        name: /^(Default Agent|agent\.[a-zA-Z]+|默认智能体)$/,
      }),
    );
    view.rerender(
      <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
    );
    expect(
      screen.getByText("会话 1").closest('[aria-hidden="false"]'),
    ).toBeTruthy();
    expect(
      screen.getByText("会话 2").closest('[aria-hidden="false"]'),
    ).toBeTruthy();
  });

  describe("scrollbar stability & scroll state", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("marks scrollArea data-scrolling during active scroll and clears it after settling", () => {
      vi.useFakeTimers();
      const { container } = renderWithProviders(
        <SidebarAgentAccordion onNewChat={vi.fn()} onSessionClick={vi.fn()} />,
        { initialEntries: ["/chat"] },
      );

      const scrollArea = container.querySelector<HTMLElement>(
        '[class*="scrollArea"]',
      );
      expect(scrollArea).toBeTruthy();
      expect(scrollArea?.dataset.scrolling).toBeUndefined();

      fireEvent.scroll(scrollArea!);
      expect(scrollArea?.dataset.scrolling).toBe("true");

      act(() => {
        vi.advanceTimersByTime(750);
      });
      expect(scrollArea?.dataset.scrolling).toBeUndefined();
    });

    it("reserves a fixed outer scrollbar gutter without mixing unscoped scrollbar-width with ::-webkit-scrollbar", () => {
      const accordionStyles = readFileSync(
        join(process.cwd(), "src/layouts/sidebarAgentAccordion.module.less"),
        "utf8",
      );
      const start = accordionStyles.indexOf(".scrollArea {");
      const fallbackStart = accordionStyles.indexOf(
        "@supports not selector(::-webkit-scrollbar)",
        start,
      );
      expect(start).toBeGreaterThanOrEqual(0);
      expect(fallbackStart).toBeGreaterThan(start);

      const primaryRule = accordionStyles.slice(start, fallbackStart);
      expect(primaryRule).toContain("overflow-y: scroll;");
      expect(primaryRule).toContain("margin-right: -10px;");
      expect(primaryRule).toContain("padding: 0 4px 8px 0;");
      expect(primaryRule).toContain("&::-webkit-scrollbar");
      expect(primaryRule).not.toContain("scrollbar-width:");
      expect(primaryRule).not.toContain("scrollbar-color:");
    });
  });
});
