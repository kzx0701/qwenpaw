import { Badge, Popover, Progress, Spin, Tooltip } from "antd";
import {
  CircleCheck as CheckCircleOutlined,
  Check as CheckOutlined,
  Copy as CopyOutlined,
  CircleAlert as ExclamationCircleOutlined,
  RefreshCw as SyncOutlined,
  Tag as TagOutlined,
} from "lucide-react";
import { Button, Modal } from "@agentscope-ai/design";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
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
import { formatBytes } from "../utils/formatBytes";
import { formatDisplayVersion } from "../utils/formatVersion";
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
  const reducedMotion = useReducedMotion();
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
  const displayVersion = formatDisplayVersion(version);
  const displayDesktopVersion = formatDisplayVersion(desktop.version);
  const modalVersion = formatDisplayVersion(
    onDesktop ? updateModalVersion || desktop.version : latestVersion,
  );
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
    isBackgroundActive &&
    desktop.phase === "downloading" &&
    desktop.total &&
    desktop.total > 0
      ? Math.min(99, Math.round((desktop.downloaded / desktop.total) * 100))
      : undefined;
  const throughputBps = desktop.throughputBps ?? 0;
  const downloadDetailLine =
    isBackgroundActive && desktop.phase === "downloading" && desktop.total
      ? t("sidebar.updateModal.downloadProgress", {
          done: formatBytes(desktop.downloaded),
          total: formatBytes(desktop.total),
          rate: `${formatBytes(throughputBps)}/s`,
        })
      : null;
  const backgroundDownloadTitle =
    backgroundDownloadPercent !== undefined
      ? downloadDetailLine
        ? `${t("sidebar.updateModal.backgroundDownloading")} ${backgroundDownloadPercent}% (${downloadDetailLine})`
        : `${t("sidebar.updateModal.backgroundDownloading")} ${backgroundDownloadPercent}%`
      : t("sidebar.updateModal.backgroundDownloading");
  const backgroundFailureTitle = desktop.error?.message
    ? `${t("sidebar.updateModal.backgroundFailed")}: ${desktop.error.message}`
    : t("sidebar.updateModal.backgroundFailed");
  const showInlineProgress =
    isBackgroundActive ||
    isApplyingDownloadedUpdate ||
    isReady ||
    isBackgroundFailed;
  const handleOpenUpdateModal = (override?: {
    version?: string;
    body?: string | null;
  }) => {
    if (!onDesktop) return;
    const targetVersion = formatDisplayVersion(
      override?.version || desktop.version,
    );
    const targetBody =
      override && "body" in override
        ? (override.body?.trim() ?? "")
        : desktop.body;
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
    if (isBackgroundActive || isApplyingDownloadedUpdate) {
      return;
    }
    if (desktop.checking) return;

    let outcome;
    try {
      outcome = await desktop.checkForUpdate();
    } catch {
      outcome = { status: "error" as const, message: "" };
    }
    if (outcome.status === "available") {
      handleOpenUpdateModal(outcome.info);
    } else if (outcome.status === "downloaded") {
      handleOpenUpdateModal({
        version: outcome.version,
        ...(outcome.body !== undefined ? { body: outcome.body } : {}),
      });
    } else if (outcome.status === "error" && (isReady || hasUpdate)) {
      handleOpenUpdateModal();
    } else {
      message.success(
        t("sidebar.updateModal.upToDate", {
          version: displayVersion,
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
      className={onDesktop ? styles.versionBadgeClickable : undefined}
      aria-busy={isCheckingManual || undefined}
      onClick={onDesktop ? () => void handleVersionClick() : undefined}
    >
      <Badge
        dot={hasUpdate && !isReady && !isBackgroundActive}
        color="#2f6cff"
        offset={[3, 1]}
      >
        <span className={styles.versionBadge}>v{displayVersion}</span>
      </Badge>
    </span>
  ) : null;

  const progressFillStatus = isReady
    ? "ready"
    : isApplyingDownloadedUpdate
      ? "installing"
      : isBackgroundFailed
        ? "failed"
        : undefined;
  const isIndeterminate =
    isBackgroundActive && backgroundDownloadPercent === undefined;
  const progressValueNow = isReady
    ? 100
    : isApplyingDownloadedUpdate
      ? 100
      : backgroundDownloadPercent;

  const inlineProgressRow = (
    <AnimatePresence initial={false}>
      {showInlineProgress && (
        <motion.div
          key="version-progress-row"
          className={styles.appBrandProgressRow}
          initial={reducedMotion ? false : { opacity: 0, y: -2 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reducedMotion ? undefined : { opacity: 0, y: -2 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          <div
            className={styles.appBrandProgressTrack}
            role="progressbar"
            aria-label={
              isBackgroundFailed
                ? backgroundFailureTitle
                : isReady
                  ? t("sidebar.updateModal.readyToInstall")
                  : backgroundDownloadTitle
            }
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressValueNow}
            data-status={progressFillStatus}
          >
            <span
              className={styles.appBrandProgressFill}
              data-indeterminate={isIndeterminate ? "true" : undefined}
              data-status={progressFillStatus}
              style={
                !isIndeterminate && progressValueNow !== undefined
                  ? { width: `${progressValueNow}%` }
                  : undefined
              }
            />
          </div>

          {isBackgroundActive && backgroundDownloadPercent !== undefined && (
            <span className={styles.appBrandProgressText}>
              {backgroundDownloadPercent}%
            </span>
          )}

          {isBackgroundActive && backgroundDownloadPercent === undefined && (
            <SyncOutlined
              size={10}
              data-spinning={true}
              className={styles.appBrandUpdateIcon}
            />
          )}

          {isReady && (
            <Popover
              content={
                <div style={{ textAlign: "center" }}>
                  <p style={{ marginBottom: 12 }}>
                    {t("sidebar.updateModal.readyToInstallHint", {
                      version: displayDesktopVersion,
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
                <button
                  type="button"
                  aria-label={t("sidebar.updateModal.readyToInstall")}
                  className={styles.appBrandStatusBtn}
                >
                  <CheckCircleOutlined
                    size={11}
                    className={styles.appBrandReadyIcon}
                  />
                </button>
              </Tooltip>
            </Popover>
          )}

          {isBackgroundFailed && (
            <Tooltip title={backgroundFailureTitle}>
              <button
                type="button"
                aria-label={backgroundFailureTitle}
                className={styles.appBrandStatusBtn}
                onClick={() => void desktop.startBackgroundDownload()}
              >
                <ExclamationCircleOutlined
                  size={11}
                  className={styles.appBrandFailedIcon}
                />
              </button>
            </Tooltip>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );

  const tooltipTitle = isBackgroundActive
    ? backgroundDownloadTitle
    : isApplyingDownloadedUpdate
      ? t("sidebar.updateModal.installing")
      : isReady
        ? t("sidebar.updateModal.readyToInstall")
        : hasUpdate && desktop.version
          ? t("sidebar.newVersion", { version: displayDesktopVersion })
          : t("sidebar.updateModal.clickToCheck");

  const activeProgressPopoverContent = (
    <div className={styles.appBrandProgressPopover}>
      <Progress
        percent={progressValueNow ?? 0}
        status="active"
        size="small"
        showInfo={progressValueNow !== undefined}
      />
      {downloadDetailLine && (
        <span className={styles.appBrandProgressPopoverMeta}>
          {downloadDetailLine}
        </span>
      )}
    </div>
  );

  const versionAnchorNode =
    versionBadgeNode || showInlineProgress ? (
      <span
        className={styles.appBrandVersionAnchor}
        data-has-progress={showInlineProgress ? "true" : undefined}
      >
        {onDesktop && !(isBackgroundActive || isApplyingDownloadedUpdate) ? (
          versionBadgeNode ? (
            <Tooltip title={tooltipTitle}>{versionBadgeNode}</Tooltip>
          ) : null
        ) : (
          versionBadgeNode
        )}
        {inlineProgressRow}
      </span>
    ) : null;

  const versionAnchorWithPopover = versionAnchorNode ? (
    onDesktop && (isBackgroundActive || isApplyingDownloadedUpdate) ? (
      <Popover
        title={
          isApplyingDownloadedUpdate
            ? t("sidebar.updateModal.installing")
            : t("sidebar.updateModal.downloadingTo", {
                version: displayDesktopVersion || displayVersion,
              })
        }
        content={activeProgressPopoverContent}
        trigger="click"
      >
        <Tooltip title={tooltipTitle}>{versionAnchorNode}</Tooltip>
      </Popover>
    ) : (
      versionAnchorNode
    )
  ) : null;

  const versionContent = (
    <span className={styles.appBrandVersionArea}>
      <span className={styles.appBrandVersionRow}>
        {versionAnchorWithPopover}
      </span>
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
              Version {modalVersion || displayVersion}
            </span>
            <div className={styles.updateModalBannerTitle}>
              {t("sidebar.updateModal.title", {
                version: modalVersion || displayVersion,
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
