// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getVersion: vi.fn(),
  isDesktopApp: vi.fn(() => false),
  message: {
    info: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
  },
  desktopState: {
    phase: "idle",
    checking: false,
    isBackground: false,
    hasUpdate: false,
    supportsLaterInstall: false,
    version: "",
    body: "",
    downloaded: 0,
    total: null as number | null,
    throughputBps: 0,
    error: null as { message?: string } | null,
    checkForUpdate: vi.fn(),
    installDownloaded: vi.fn(),
    startBackgroundDownload: vi.fn(),
    startInstall: vi.fn(),
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown) =>
      typeof fallback === "string" ? fallback : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("../api", () => ({
  default: { getVersion: mocks.getVersion },
}));

vi.mock("../hooks/useAppMessage", () => ({
  useAppMessage: () => ({ message: mocks.message }),
}));

vi.mock("../contexts/ThemeContext", () => ({
  useTheme: () => ({ isDark: false }),
}));

vi.mock("../contexts/DesktopUpdateContext", () => ({
  useDesktopUpdate: () => mocks.desktopState,
}));

vi.mock("../plugins/registry/Slot", () => ({
  Slot: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("../tauri/backendRuntime", () => ({
  isDesktopApp: () => mocks.isDesktopApp(),
}));

import AppBrand from "./AppBrand";

describe("AppBrand", () => {
  beforeEach(() => {
    mocks.getVersion.mockReset().mockResolvedValue({ version: "1.0.0" });
    mocks.isDesktopApp.mockReturnValue(false);
    mocks.message.info.mockReset();
    mocks.message.success.mockReset();
    mocks.message.error.mockReset();
    mocks.desktopState.phase = "idle";
    mocks.desktopState.checking = false;
    mocks.desktopState.isBackground = false;
    mocks.desktopState.hasUpdate = false;
    mocks.desktopState.supportsLaterInstall = false;
    mocks.desktopState.version = "";
    mocks.desktopState.body = "";
    mocks.desktopState.downloaded = 0;
    mocks.desktopState.total = null;
    mocks.desktopState.throughputBps = 0;
    mocks.desktopState.error = null;
    mocks.desktopState.checkForUpdate
      .mockReset()
      .mockResolvedValue({ status: "up-to-date" });
    mocks.desktopState.installDownloaded.mockReset();
    mocks.desktopState.startBackgroundDownload.mockReset();
    mocks.desktopState.startInstall.mockReset();
    const oldRelease = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({
          json: () =>
            Promise.resolve({
              info: { version: "2.0.0" },
              releases: {
                "2.0.0": [{ upload_time_iso_8601: oldRelease }],
              },
            }),
        })
        .mockResolvedValue({ ok: false }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the shared logo, version, and action without polling upstream PyPI", async () => {
    render(<AppBrand action={<button type="button">Collapse</button>} />);

    expect(screen.getByRole("img", { name: "新小蝶" })).toHaveAttribute(
      "src",
      "/newdee-avatar.png",
    );
    expect(screen.getByRole("button", { name: "Collapse" })).toBeVisible();
    const version = await screen.findByText("v1.0.0");
    expect(document.querySelector(".ant-badge-dot")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();

    fireEvent.click(version);
    expect(screen.queryByText("Version 2.0.0")).toBeNull();
  });

  it("uses a provided sidebar version without requesting it again", async () => {
    render(<AppBrand version="1.2.3" />);

    expect(await screen.findByText("v1.2.3")).toBeVisible();
    expect(mocks.getVersion).not.toHaveBeenCalled();
  });

  it("stays mounted while its sidebar presentation is hidden", async () => {
    const { container, rerender } = render(<AppBrand version="1.2.3" />);

    expect(await screen.findByText("v1.2.3")).toBeVisible();
    rerender(<AppBrand hidden version="1.2.3" />);

    expect(
      container.querySelector('img[alt="新小蝶"]')?.closest("div"),
    ).toHaveAttribute("hidden");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("triggers manual update check and opens modal when desktop update is available", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.checkForUpdate.mockResolvedValueOnce({
      status: "available",
      info: {
        version: "2.3.0+post.7",
        body: "Release notes for 2.3.0+post.7",
        supportsLaterInstall: true,
      },
    });

    render(<AppBrand version="2.3.0+post.1" />);

    const badge = await screen.findByText("v2.3.0+post.1");
    fireEvent.click(badge);

    expect(mocks.desktopState.checkForUpdate).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText("Release notes for 2.3.0+post.7"),
    ).toBeVisible();
  });

  it("shows app-context success toast when desktop version is up to date", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.checkForUpdate.mockResolvedValueOnce({
      status: "up-to-date",
    });

    render(<AppBrand version="2.3.0.post1008" />);

    const badge = await screen.findByText("v2.3.0.post1.08");
    fireEvent.click(badge);

    await vi.waitFor(() => {
      expect(mocks.message.success).toHaveBeenCalledWith(
        "sidebar.updateModal.upToDate",
      );
    });
  });

  it("keeps versionBadge class directly on inner version text inside Badge", async () => {
    mocks.isDesktopApp.mockReturnValue(true);

    render(<AppBrand version="2.3.0.post1009" />);

    const textNode = await screen.findByText("v2.3.0.post1.09");
    expect(textNode.className).toMatch(/versionBadge/);
    expect(textNode.closest(".ant-badge")).not.toBeNull();
  });

  it("shows up-to-date toast instead of error when manual desktop check fails", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.checkForUpdate.mockResolvedValueOnce({
      status: "error",
      message: "error decoding response body",
    });

    render(<AppBrand version="2.3.0.post1009" />);

    const badge = await screen.findByText("v2.3.0.post1.09");
    fireEvent.click(badge);

    await vi.waitFor(() => {
      expect(mocks.message.success).toHaveBeenCalledWith(
        "sidebar.updateModal.upToDate",
      );
    });
    expect(mocks.message.error).not.toHaveBeenCalled();
  });

  it("shows up-to-date toast when manual desktop check rejects", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.checkForUpdate.mockRejectedValueOnce(
      new Error("network failed"),
    );

    render(<AppBrand version="2.3.0.post1009" />);

    const badge = await screen.findByText("v2.3.0.post1.09");
    fireEvent.click(badge);

    await vi.waitFor(() => {
      expect(mocks.message.success).toHaveBeenCalledWith(
        "sidebar.updateModal.upToDate",
      );
    });
    expect(mocks.message.error).not.toHaveBeenCalled();
  });

  it("keeps version badge visually unchanged without flashing icon during manual check", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.checking = true;

    const { container } = render(<AppBrand version="2.3.0.post1010" />);

    const textNode = await screen.findByText("v2.3.0.post1.10");
    expect(container.querySelector('[data-spinning="true"]')).toBeNull();
    expect(container.querySelector('[data-checking="true"]')).toBeNull();
    expect(textNode.closest('[aria-busy="true"]')).not.toBeNull();
  });

  it("still renders spinning icon and indeterminate progress bar when total is unknown", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.isBackground = true;
    mocks.desktopState.phase = "downloading";
    mocks.desktopState.total = null;

    const { container } = render(<AppBrand version="2.3.0.post1010" />);

    await screen.findByText("v2.3.0.post1.10");
    expect(container.querySelector('[data-spinning="true"]')).not.toBeNull();
    const bar = screen.getByRole("progressbar");
    expect(bar).toBeInTheDocument();
    expect(
      bar.querySelector('[data-indeterminate="true"]'),
    ).not.toBeNull();
  });

  it("renders determinate percentage and progress bar below version while downloading", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.isBackground = true;
    mocks.desktopState.phase = "downloading";
    mocks.desktopState.version = "2.4.0";
    mocks.desktopState.downloaded = 450;
    mocks.desktopState.total = 1000;
    mocks.desktopState.throughputBps = 1024 * 1024;

    render(<AppBrand version="2.3.0.post1010" />);

    const versionNode = await screen.findByText("v2.3.0.post1.10");
    expect(await screen.findByText("45%")).toBeVisible();
    const bar = screen.getByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "45");
    const fill = bar.firstElementChild as HTMLElement;
    expect(fill.style.width).toBe("45%");

    fireEvent.mouseEnter(versionNode);
    fireEvent.click(versionNode);
    expect(mocks.message.info).not.toHaveBeenCalled();
    expect(
      await screen.findByText("sidebar.updateModal.downloadingTo"),
    ).toBeInTheDocument();
    expect(document.querySelector(".ant-tooltip")).toBeNull();
  });

  it("formats remote update modal version from SemVer post metadata", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.checkForUpdate.mockResolvedValueOnce({
      status: "available",
      info: {
        version: "2.3.0+post.1014",
        body: "Release notes",
        supportsLaterInstall: true,
      },
    });

    render(<AppBrand version="2.3.0.post1013" />);

    fireEvent.click(await screen.findByText("v2.3.0.post1.13"));
    expect(
      await screen.findByText("Version 2.3.0.post1.14"),
    ).toBeInTheDocument();
  });

  it("renders ready and failed progress bar states below version", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.isBackground = true;
    mocks.desktopState.phase = "downloaded";
    mocks.desktopState.version = "2.4.0";

    const { rerender } = render(<AppBrand version="2.3.0.post1010" />);
    const readyBar = await screen.findByRole("progressbar");
    expect(readyBar).toHaveAttribute("data-status", "ready");
    expect(readyBar).toHaveAttribute("aria-valuenow", "100");

    mocks.desktopState.phase = "failed";
    mocks.desktopState.error = { message: "network timeout" };
    rerender(<AppBrand version="2.3.0.post1010" />);
    const failedBar = await screen.findByRole("progressbar");
    expect(failedBar).toHaveAttribute("data-status", "failed");
  });

  it("re-checks remote latest.json on click even when hasUpdate is already true", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.hasUpdate = true;
    mocks.desktopState.version = "2.4.0";
    mocks.desktopState.body = "Old release notes";
    mocks.desktopState.checkForUpdate.mockResolvedValueOnce({
      status: "available",
      info: {
        version: "2.4.0",
        body: "Updated release notes",
        supportsLaterInstall: true,
      },
    });

    render(<AppBrand version="2.3.0" />);

    fireEvent.click(await screen.findByText("v2.3.0"));

    expect(mocks.desktopState.checkForUpdate).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Updated release notes")).toBeVisible();
    expect(screen.queryByText("Old release notes")).toBeNull();
  });

  it("re-checks remote notes on click when update is already downloaded", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.phase = "downloaded";
    mocks.desktopState.hasUpdate = true;
    mocks.desktopState.version = "2.4.0";
    mocks.desktopState.body = "Stale downloaded notes";
    mocks.desktopState.checkForUpdate.mockResolvedValueOnce({
      status: "downloaded",
      version: "2.4.0",
      body: "Fresh downloaded notes",
    });

    render(<AppBrand version="2.3.0" />);

    fireEvent.click(await screen.findByText("v2.3.0"));

    expect(mocks.desktopState.checkForUpdate).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Fresh downloaded notes")).toBeVisible();
    expect(screen.queryByText("Stale downloaded notes")).toBeNull();
  });

  it("falls back to existing update modal when re-check errors while hasUpdate is true", async () => {
    mocks.isDesktopApp.mockReturnValue(true);
    mocks.desktopState.hasUpdate = true;
    mocks.desktopState.version = "2.4.0";
    mocks.desktopState.body = "Known release notes";
    mocks.desktopState.checkForUpdate.mockResolvedValueOnce({
      status: "error",
      message: "network error",
    });

    render(<AppBrand version="2.3.0" />);

    fireEvent.click(await screen.findByText("v2.3.0"));

    expect(await screen.findByText("Known release notes")).toBeVisible();
    expect(mocks.message.success).not.toHaveBeenCalled();
  });
});
