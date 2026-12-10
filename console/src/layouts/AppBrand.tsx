import { Badge, Popover, Spin, Tooltip } from "antd";
import {
  CircleCheck as CheckCircleOutlined,
  Check as CheckOutlined,
  Copy as CopyOutlined,
  CircleAlert as ExclamationCircleOutlined,
  RefreshCw as SyncOutlined,
  Tag as TagOutlined,
} from "lucide-react";
import { Button, Modal } from "@agentscope-ai/design";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useTranslation } from "react-i18next";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import api from "../api";
import { ExternalMarkdownLink } from "../components/Markdown/externalLinkComponents";
import { useDesktopUpdate } from "../contexts/DesktopUpdateContext";
import { useAppMessage } from "../hooks/useAppMessage";
import { Slot } from "../plugins/registry/Slot";
import { isDesktopApp } from "../tauri/backendRuntime";
import { openExternalLink } from "../utils/openExternalLink";
import { getReleaseNotesUrl } from "./constants";
import styles from "./index.module.less";

function UpdateCodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className={styles.codeBlock}>
      <code className={styles.codeBlockInner}>{code}</code>
      <button
        className={`${styles.copyBtn} ${
          copied ? styles.copyBtnCopied : styles.copyBtnDefault
        }`}
        onClick={handleCopy}
        title="Copy"
      >
        {copied ? <CheckOutlined size="1em" /> : <CopyOutlined size="1em" />}
      </button>
    </div>
  );
}

interface AppBrandProps {
  action?: ReactNode;
  hidden?: boolean;
  version?: string;
}

export default function AppBrand({
  action,
  hidden = false,
  version: versionProp,
}: AppBrandProps) {
  const { t, i18n } = useTranslation();
  const { message } = useAppMessage();
  const desktop = useDesktopUpdate();
  const onDesktop = isDesktopApp();
  const [loadedVersion, setLoadedVersion] = useState("");
  const version = versionProp ?? loadedVersion;
  const [latestVersion] = useState("");
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [updateModalVersion, setUpdateModalVersion] = useState("");
  const [updateMarkdown, setUpdateMarkdown] = useState("");
  const logoClicksRef = useRef<number[]>([]);

  useEffect(() => {
    if (versionProp !== undefined) return;
    void api
      .getVersion()
      .then((response) => setLoadedVersion(response?.version ?? ""))
      .catch(() => {});
  }, [versionProp]);

  const hasUpdate = onDesktop ? desktop.hasUpdate : false;
  const modalVersion = onDesktop
    ? updateModalVersion || desktop.version
    : latestVersion;
  const isCheckingManual = onDesktop && desktop.checking;
  const isBackgroundActive =
    onDesktop &&
    desktop.isBackground &&
    (desktop.phase === "checking" || desktop.phase === "downloading");
  const isReady = onDesktop && desktop.phase === "downloaded";
  const isApplyingDownloadedUpdate =
    onDesktop && desktop.phase === "installing";
  const isBackgroundFailed =
    onDesktop && desktop.isBackground && desktop.phase === "failed";
  const backgroundDownloadPercent =
    isBackgroundActive && desktop.phase === "downloading" && desktop.total
      ? Math.min(99, Math.round((desktop.downloaded / desktop.total) * 100))
      : undefined;
  const backgroundDownloadTitle =
    backgroundDownloadPercent !== undefined
      ? `${t(
          "sidebar.updateModal.backgroundDownloading",
        )} ${backgroundDownloadPercent}%`
      : t("sidebar.updateModal.backgroundDownloading");
  const backgroundFailureTitle = desktop.error?.message
    ? `${t("sidebar.updateModal.backgroundFailed")}: ${desktop.error.message}`
    : t("sidebar.updateModal.backgroundFailed");
  const handleOpenUpdateModal = (override?: {
    version?: string;
    body?: string | null;
  }) => {
    if (!onDesktop) return;
    const targetVersion = override?.version || desktop.version;
    const targetBody = override?.body?.trim() || desktop.body;
    setUpdateModalVersion(targetVersion);
    setUpdateModalOpen(true);
    setUpdateMarkdown(
      targetBody ||
        t("sidebar.updateModal.desktopInstallHint", {
          version: targetVersion,
        }),
    );
  };

  const handleVersionClick = async () => {
    if (!onDesktop) return;
    if (isBackgroundActive) {
      message.info(backgroundDownloadTitle);
      return;
    }
    if (isReady || hasUpdate) {
      handleOpenUpdateModal();
      return;
    }
    if (desktop.checking) return;

    const outcome = await desktop.checkForUpdate();
    if (outcome.status === "available") {
      handleOpenUpdateModal(outcome.info);
    } else if (outcome.status === "downloaded") {
      handleOpenUpdateModal({ version: outcome.version });
    } else if (outcome.status === "up-to-date") {
      message.success(
        t("sidebar.updateModal.upToDate", {
          version,
        }),
      );
    } else {
      message.error(
        t("sidebar.updateModal.checkFailed", {
          error: outcome.message,
        }),
      );
    }
  };

  const handleLogoClick = () => {
    if (!onDesktop) return;
    const now = Date.now();
    logoClicksRef.current = logoClicksRef.current.filter(
      (time) => time > now - 3000,
    );
    logoClicksRef.current.push(now);
    if (logoClicksRef.current.length < 8) return;

    logoClicksRef.current = [];
    void invoke("open_devtools")
      .then(() => message.success("DevTools opened"))
      .catch((error: unknown) => {
        const detail = error instanceof Error ? error.message : String(error);
        console.error("Failed to open DevTools:", detail);
        message.error(`DevTools error: ${detail}`);
      });
  };

  const versionBadgeNode = version ? (
    <span
      className={`${styles.versionBadge} ${
        onDesktop ? styles.versionBadgeClickable : ""
      }`}
      onClick={onDesktop ? () => void handleVersionClick() : undefined}
    >
      <Badge
        dot={hasUpdate && !isReady && !isBackgroundActive}
        color="#2f6cff"
        offset={[3, 1]}
      >
        <span>v{version}</span>
      </Badge>
    </span>
  ) : null;

  const versionContent = (
    <span className={styles.appBrandVersionArea}>
      {versionBadgeNode &&
        (onDesktop ? (
          <Tooltip
            title={
              isCheckingManual
                ? t("sidebar.updateModal.checking")
                : hasUpdate && desktop.version
                  ? t("sidebar.newVersion", { version: desktop.version })
                  : t("sidebar.updateModal.clickToCheck")
            }
          >
            {versionBadgeNode}
          </Tooltip>
        ) : (
          versionBadgeNode
        ))}
      {(isBackgroundActive || isCheckingManual) && (
        <Tooltip
          title={
            isCheckingManual
              ? t("sidebar.updateModal.checking")
              : backgroundDownloadTitle
          }
        >
          <SyncOutlined
            size="1em"
            data-spinning={true}
            className={styles.appBrandUpdateIcon}
          />
        </Tooltip>
      )}
      {isReady && (
        <Popover
          content={
            <div style={{ textAlign: "center" }}>
              <p style={{ marginBottom: 12 }}>
                {t("sidebar.updateModal.readyToInstallHint", {
                  version: desktop.version,
                })}
              </p>
              <Button
                type="primary"
                size="small"
                onClick={() => void desktop.installDownloaded()}
                loading={isApplyingDownloadedUpdate}
              >
                {t("sidebar.updateModal.restartNow")}
              </Button>
            </div>
          }
          title={t("sidebar.updateModal.readyToInstall")}
          trigger="click"
        >
          <Tooltip title={t("sidebar.updateModal.readyToInstall")}>
            <CheckCircleOutlined
              size="1em"
              className={styles.appBrandReadyIcon}
            />
          </Tooltip>
        </Popover>
      )}
      {isBackgroundFailed && (
        <Tooltip title={backgroundFailureTitle}>
          <ExclamationCircleOutlined
            size="1em"
            className={styles.appBrandFailedIcon}
            onClick={() => void desktop.startBackgroundDownload()}
          />
        </Tooltip>
      )}
    </span>
  );

  return (
    <>
      <div className={styles.appBrand} hidden={hidden}>
        <span className={styles.appBrandLogo} onClick={handleLogoClick}>
          <Slot name="header.logo" kind="replace">
            <span className={styles.brandLockup}>
              <img
                src={`${import.meta.env.BASE_URL}newdee-avatar.png`}
                alt="新小蝶"
                className={styles.brandMark}
              />
              <span className={styles.brandName}>新小蝶</span>
            </span>
          </Slot>
        </span>
        <span className={styles.logoDivider} />
        {versionContent}
        {action && <span className={styles.appBrandAction}>{action}</span>}
      </div>

      <Modal
        title={null}
        open={updateModalOpen}
        onCancel={() => setUpdateModalOpen(false)}
        footer={[
          <Button key="close" onClick={() => setUpdateModalOpen(false)}>
            {t("common.close")}
          </Button>,
          onDesktop && !isReady && desktop.supportsLaterInstall ? (
            <Button
              key="later"
              onClick={() => {
                setUpdateModalOpen(false);
                void desktop.startBackgroundDownload();
              }}
            >
              {t("sidebar.updateModal.updateLater")}
            </Button>
          ) : null,
          onDesktop ? (
            <Button
              key="install"
              type="primary"
              className={styles.updateViewReleasesBtn}
              onClick={() => {
                setUpdateModalOpen(false);
                if (isReady) {
                  void desktop.installDownloaded();
                } else {
                  void desktop.startInstall();
                }
              }}
            >
              {t("sidebar.updateModal.installDesktopUpdate")}
            </Button>
          ) : (
            <Button
              key="releases"
              type="primary"
              className={styles.updateViewReleasesBtn}
              onClick={() =>
                openExternalLink(getReleaseNotesUrl(i18n.language))
              }
            >
              {t("sidebar.updateModal.viewReleases")}
            </Button>
          ),
        ].filter(Boolean)}
        width={960}
        className={styles.updateModal}
      >
        <div className={styles.updateModalBanner}>
          <div className={styles.updateModalBannerLeft}>
            <span className={styles.updateModalVersionTag}>
              <TagOutlined size="1em" />
              Version {modalVersion || version}
            </span>
            <div className={styles.updateModalBannerTitle}>
              {t("sidebar.updateModal.title", {
                version: modalVersion || version,
              })}
            </div>
          </div>
          <img
            src={`${import.meta.env.BASE_URL}newdee-avatar.png`}
            alt=""
            aria-hidden="true"
            className={styles.updateModalBannerMascot}
          />
        </div>

        <div className={styles.updateModalBody}>
          {updateMarkdown ? (
            <ReactMarkdown
              remarkPlugins={[remarkGfm, remarkMath]}
              rehypePlugins={[rehypeKatex]}
              components={{
                a: ExternalMarkdownLink,
                code({ node, className, children, ...props }) {
                  const match = /language-(\w+)/.exec(className || "");
                  const isBlock =
                    node?.position?.start?.line !== node?.position?.end?.line ||
                    match;
                  return isBlock ? (
                    <UpdateCodeBlock
                      code={String(children).replace(/\n$/, "")}
                    />
                  ) : (
                    <code className={styles.codeInline} {...props}>
                      {children}
                    </code>
                  );
                },
              }}
            >
              {updateMarkdown}
            </ReactMarkdown>
          ) : (
            <div className={styles.updateModalSpinWrapper}>
              <Spin />
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
