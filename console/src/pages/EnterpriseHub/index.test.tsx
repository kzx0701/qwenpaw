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
  createPersonalRequest: vi.fn(),
  downloadPersonalRequestFile: vi.fn(),
  activatePersonal: vi.fn(),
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
      createPersonalRequest: mocks.createPersonalRequest,
      downloadPersonalRequestFile: mocks.downloadPersonalRequestFile,
      activatePersonal: mocks.activatePersonal,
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
      personalLicense: null,
      baseUrl: null,
      username: null,
      usage: null,
      rememberAccount: true,
      rememberPassword: false,
      savedProfiles: [],
    });
    mocks.connect.mockReset();
    mocks.createPersonalRequest.mockReset();
    mocks.downloadPersonalRequestFile.mockReset().mockResolvedValue(true);
    mocks.activatePersonal.mockReset();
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

  it("defaults to enterprise tab and shows personal activation view when unlicensed", async () => {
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
      expect(
        screen.getByPlaceholderText("粘贴激活码（ND1....）"),
      ).toBeInTheDocument();
      expect(
        screen.queryByPlaceholderText("输入企业用户名"),
      ).not.toBeInTheDocument();
    });
  });

  it("generates request code, downloads file, and activates via signed invite code", async () => {
    mocks.createPersonalRequest.mockResolvedValueOnce({
      requestCode: "NDREQ1.payload.chk12345",
      filename: "新小蝶激活申请_张三_20261215.txt",
      fileContent: "NDREQ1.payload.chk12345",
      deviceIdPreview: "abcd1234",
      createdAt: 1765768713,
    });
    mocks.activatePersonal
      .mockRejectedValueOnce(new Error("invite_code_device_mismatch"))
      .mockResolvedValueOnce({
        connected: false,
        personalMode: false,
        personalLicense: {
          valid: true,
          expired: false,
          company: "新蝶数科",
          username: "张三",
          phone: "13800138000",
          expiresAt: null,
        },
        baseUrl: null,
        username: null,
        usage: null,
      });
    mocks.connectPersonal.mockResolvedValueOnce({
      connected: false,
      personalMode: true,
      personalLicense: {
        valid: true,
        expired: false,
        company: "新蝶数科",
        username: "张三",
        phone: "13800138000",
        expiresAt: null,
      },
      baseUrl: null,
      username: null,
      usage: null,
    });

    renderStandalone();

    fireEvent.click(await screen.findByRole("tab", { name: "个人用户" }));
    fireEvent.click(await screen.findByText("还没有激活码？生成申请码"));

    fireEvent.change(
      await screen.findByPlaceholderText("输入所在公司或团队名称"),
      { target: { value: "新蝶数科" } },
    );
    fireEvent.change(screen.getByPlaceholderText("输入您的姓名或常用用户名"), {
      target: { value: "张三" },
    });
    fireEvent.change(screen.getByPlaceholderText("输入用于联系的手机号"), {
      target: { value: "13800138000" },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "生成申请码" }));
    });

    await waitFor(() => {
      expect(mocks.createPersonalRequest).toHaveBeenCalledWith({
        company: "新蝶数科",
        username: "张三",
        phone: "13800138000",
      });
      expect(screen.getByText("NDREQ1.payload.chk12345")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "下载申请码文件" }));
    await waitFor(() => {
      expect(mocks.downloadPersonalRequestFile).toHaveBeenCalledWith(
        {
          company: "新蝶数科",
          username: "张三",
          phone: "13800138000",
        },
        "新小蝶激活申请_张三_20261215.txt",
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "前往激活" }));

    const inviteInput = await screen.findByPlaceholderText(
      "粘贴激活码（ND1....）",
    );
    fireEvent.change(inviteInput, { target: { value: "ND1.bad.sig" } });
    fireEvent.click(screen.getByRole("button", { name: "激活" }));

    expect(
      await screen.findByText("该邀请码已绑定其他设备，无法在当前电脑使用"),
    ).toBeInTheDocument();

    fireEvent.change(inviteInput, { target: { value: "ND1.valid.sig" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "激活" }));
    });

    await waitFor(() => {
      expect(mocks.activatePersonal).toHaveBeenLastCalledWith("ND1.valid.sig");
      expect(screen.getByText("本机已激活")).toBeInTheDocument();
    });
    expect(screen.queryByText("chat workspace")).not.toBeInTheDocument();
    expect(mocks.connectPersonal).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "进入工作空间" }));
    });

    await waitFor(() => {
      expect(mocks.connectPersonal).toHaveBeenCalledWith(undefined);
      expect(mocks.emitEnterpriseHubStatusChanged).toHaveBeenCalledWith(
        expect.objectContaining({
          connected: false,
          personalMode: true,
        }),
      );
      expect(screen.getByText("chat workspace")).toBeInTheDocument();
    });
  });

  it("allows one-click re-entry when device already has a valid offline license", async () => {
    mocks.getStatus.mockResolvedValue({
      connected: false,
      personalMode: false,
      personalLicense: {
        valid: true,
        expired: false,
        company: "新蝶数科",
        username: "张三",
        phone: "13800138000",
        expiresAt: null,
      },
      baseUrl: null,
      username: null,
      usage: null,
      rememberAccount: true,
      rememberPassword: false,
      savedProfiles: [],
    });
    mocks.connectPersonal.mockResolvedValueOnce({
      connected: false,
      personalMode: true,
      personalLicense: {
        valid: true,
        expired: false,
        company: "新蝶数科",
        username: "张三",
        phone: "13800138000",
        expiresAt: null,
      },
      baseUrl: null,
      username: null,
      usage: null,
    });

    renderStandalone();

    fireEvent.click(await screen.findByRole("tab", { name: "个人用户" }));

    expect(await screen.findByText("本机已激活")).toBeInTheDocument();
    expect(screen.getByText("张三")).toBeInTheDocument();
    expect(screen.getByText("永久有效")).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "进入工作空间" }));
    });

    await waitFor(() => {
      expect(mocks.connectPersonal).toHaveBeenCalledWith(undefined);
      expect(screen.getByText("chat workspace")).toBeInTheDocument();
    });
  });

  it("shows form validation errors in top message instead of inline below fields", async () => {
    renderStandalone();

    fireEvent.click(await screen.findByRole("tab", { name: "个人用户" }));
    fireEvent.click(await screen.findByText("还没有激活码？生成申请码"));
    const submitBtn = await screen.findByRole("button", { name: "生成申请码" });

    await act(async () => {
      fireEvent.click(submitBtn);
    });

    await waitFor(() => {
      const topNotice = document.querySelector(".ant-message, .qwenpaw-message");
      expect(topNotice).not.toBeNull();
      expect(topNotice?.textContent).toContain("请输入公司名称");
    });
    const inlineExplains = Array.from(
      document.querySelectorAll(
        "form .ant-form-item-explain, form .qwenpaw-form-item-explain",
      ),
    );
    for (const node of inlineExplains) {
      expect(node.textContent?.trim() ?? "").toBe("");
    }
  });

  it("activates onto licensed summary card when a license file is dropped and enters workspace on click", async () => {
    mocks.activatePersonal.mockResolvedValueOnce({
      connected: false,
      personalMode: false,
      personalLicense: {
        valid: true,
        expired: false,
        company: "新蝶数科",
        username: "李四",
        phone: "13900139000",
        expiresAt: null,
      },
      baseUrl: null,
      username: null,
      usage: null,
    });
    mocks.connectPersonal.mockResolvedValueOnce({
      connected: false,
      personalMode: true,
      personalLicense: {
        valid: true,
        expired: false,
        company: "新蝶数科",
        username: "李四",
        phone: "13900139000",
        expiresAt: null,
      },
      baseUrl: null,
      username: null,
      usage: null,
    });

    renderStandalone();

    fireEvent.click(await screen.findByRole("tab", { name: "个人用户" }));

    const dropButton = await screen.findByRole("button", {
      name: /拖入授权文件直接激活/,
    });

    const badRequestFile = new File(
      ["# 申请文件\nNDREQ1.payload123.deadbeef\n"],
      "request.txt",
      { type: "text/plain" },
    );
    await act(async () => {
      fireEvent.drop(dropButton, {
        dataTransfer: { files: [badRequestFile] },
      });
    });

    await waitFor(() => {
      const topNotice = document.querySelector(".ant-message, .qwenpaw-message");
      expect(topNotice?.textContent).toContain("申请码");
    });
    expect(mocks.activatePersonal).not.toHaveBeenCalled();

    const goodLicenseFile = new File(
      ["# 新小蝶个人授权文件\nND1.droppedPayload.sigValue123\n"],
      "license.lic",
      { type: "text/plain" },
    );
    await act(async () => {
      fireEvent.drop(dropButton, {
        dataTransfer: { files: [goodLicenseFile] },
      });
    });

    await waitFor(() => {
      expect(mocks.activatePersonal).toHaveBeenCalledWith(
        "ND1.droppedPayload.sigValue123",
      );
      expect(screen.getByText("本机已激活")).toBeInTheDocument();
      expect(screen.getByText("李四")).toBeInTheDocument();
    });
    expect(screen.queryByText("chat workspace")).not.toBeInTheDocument();
    expect(mocks.connectPersonal).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "进入工作空间" }));
    });

    await waitFor(() => {
      expect(mocks.connectPersonal).toHaveBeenCalledWith(undefined);
      expect(screen.getByText("chat workspace")).toBeInTheDocument();
    });
  });

  it("resets personal sub-step to licensed or activate whenever switching back to personal tab", async () => {
    // 1) Unlicensed: navigates to request step, switches to enterprise, switches back -> activate view
    const { unmount } = renderStandalone();

    const enterpriseTab = await screen.findByRole("tab", {
      name: "企业用户",
    });
    const personalTab = screen.getByRole("tab", { name: "个人用户" });

    fireEvent.click(personalTab);
    fireEvent.click(await screen.findByText("还没有激活码？生成申请码"));
    expect(
      await screen.findByPlaceholderText("输入所在公司或团队名称"),
    ).toBeInTheDocument();

    fireEvent.click(enterpriseTab);
    fireEvent.click(personalTab);

    await waitFor(() => {
      expect(
        screen.getByPlaceholderText("粘贴激活码（ND1....）"),
      ).toBeInTheDocument();
    });

    unmount();

    // 2) Licensed: switches to activate step, switches to enterprise, switches back -> licensed card
    mocks.getStatus.mockResolvedValue({
      connected: false,
      personalMode: false,
      personalLicense: {
        valid: true,
        expired: false,
        company: "江苏新蝶数字科技有限公司",
        username: "新小蝶",
        phone: "无",
        expiresAt: null,
      },
      baseUrl: null,
      username: null,
      usage: null,
      rememberAccount: true,
      rememberPassword: false,
      savedProfiles: [],
    });

    renderStandalone();

    const enterpriseTab2 = await screen.findByRole("tab", {
      name: "企业用户",
    });
    const personalTab2 = screen.getByRole("tab", { name: "个人用户" });

    fireEvent.click(personalTab2);
    fireEvent.click(await screen.findByText("更换激活码 / 重新申请"));
    expect(
      await screen.findByPlaceholderText("粘贴激活码（ND1....）"),
    ).toBeInTheDocument();

    fireEvent.click(enterpriseTab2);
    fireEvent.click(personalTab2);

    await waitFor(() => {
      expect(screen.getByText("本机已激活")).toBeInTheDocument();
    });
  });
});
