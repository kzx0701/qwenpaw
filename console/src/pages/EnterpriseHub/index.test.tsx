// @vitest-environment jsdom
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  connect: vi.fn(),
  connectPersonal: vi.fn(),
  emitEnterpriseHubStatusChanged: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    i18n: { language: "zh-CN" },
  }),
}));

vi.mock("../../api/modules/enterpriseHub", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../api/modules/enterpriseHub")
  >();
  return {
    ...actual,
    emitEnterpriseHubStatusChanged: mocks.emitEnterpriseHubStatusChanged,
    enterpriseHubApi: {
      ...actual.enterpriseHubApi,
      getStatus: mocks.getStatus,
      connect: mocks.connect,
      connectPersonal: mocks.connectPersonal,
    },
  };
});

import EnterpriseHubPage from "./index";

describe("EnterpriseHubPage standalone dual-mode login", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.getStatus.mockReset().mockResolvedValue({
      connected: false,
      personalMode: false,
      baseUrl: null,
      username: null,
      usage: null,
      rememberAccount: true,
      rememberPassword: false,
      savedProfiles: [],
    });
    mocks.connect.mockReset();
    mocks.connectPersonal.mockReset();
    mocks.emitEnterpriseHubStatusChanged.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  function renderStandalone() {
    return render(
      <MemoryRouter initialEntries={["/enterprise-hub/connect"]}>
        <Routes>
          <Route
            path="/enterprise-hub/connect"
            element={<EnterpriseHubPage standalone />}
          />
          <Route path="/chat" element={<div>chat workspace</div>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("defaults to enterprise tab and switches to personal invite-code login", async () => {
    renderStandalone();

    const enterpriseTab = await screen.findByRole("tab", {
      name: "企业用户",
    });
    const personalTab = screen.getByRole("tab", { name: "个人用户" });

    expect(enterpriseTab).toHaveAttribute("aria-selected", "true");
    expect(personalTab).toHaveAttribute("aria-selected", "false");
    expect(screen.getByPlaceholderText("输入企业用户名")).toBeInTheDocument();

    fireEvent.click(personalTab);

    expect(personalTab).toHaveAttribute("aria-selected", "true");
    expect(enterpriseTab).toHaveAttribute("aria-selected", "false");
    await waitFor(() => {
      expect(screen.getByPlaceholderText("请输入邀请码")).toBeInTheDocument();
      expect(
        screen.queryByPlaceholderText("输入企业用户名"),
      ).not.toBeInTheDocument();
    });
  });

  it("submits invite code in personal tab and handles invalid code error", async () => {
    mocks.connectPersonal
      .mockRejectedValueOnce(new Error("invalid_invite_code"))
      .mockResolvedValueOnce({
        connected: false,
        personalMode: true,
        baseUrl: null,
        username: null,
        usage: null,
      });

    renderStandalone();

    fireEvent.click(await screen.findByRole("tab", { name: "个人用户" }));

    const input = await screen.findByPlaceholderText("请输入邀请码");
    fireEvent.change(input, { target: { value: "bad-code" } });
    fireEvent.click(screen.getByRole("button", { name: "进入工作空间" }));

    expect(
      await screen.findByText("邀请码无效，请检查后重试"),
    ).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "NEWDEE2026" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "进入工作空间" }));
    });

    await waitFor(() => {
      expect(mocks.connectPersonal).toHaveBeenLastCalledWith("NEWDEE2026");
      expect(mocks.emitEnterpriseHubStatusChanged).toHaveBeenCalledWith(
        expect.objectContaining({
          connected: false,
          personalMode: true,
        }),
      );
      expect(screen.getByText("chat workspace")).toBeInTheDocument();
    });
  });
});
