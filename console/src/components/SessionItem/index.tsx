import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Input, Popover } from "antd";
import type { InputRef } from "antd";
import { useTranslation } from "react-i18next";
import {
  Archive,
  Bot,
  Clock3,
  Copy,
  Folder,
  FolderInput,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from "lucide-react";
import { ChannelIcon } from "../../pages/Control/Channels/components";
import type { ChatStatus } from "../../api/types/chat";
import type { ChatGroup } from "../../api/types/chat";
import { useAppMessage } from "../../hooks/useAppMessage";
import { copyText } from "../../utils/clipboard";
import styles from "./sessionItem.module.less";
import SessionActions from "./SessionActions";

const MAX_LIST_NAME_CHARS = 100;
const MAX_INFO_NAME_CHARS = 500;

export interface SessionItemProps {
  // -- Data --
  sessionId: string;
  name: string;
  updatedAt?: string | null;
  channelKey?: string;
  channelLabel?: string;
  chatStatus?: ChatStatus;
  generating?: boolean;
  unseenResult?: boolean;
  archived?: boolean;
  pinned?: boolean;
  source?: "chat" | "cron" | "subagent";
  groupId?: string | null;
  groups?: ChatGroup[];

  // -- State --
  active?: boolean;
  disabled?: boolean;
  editing?: boolean;
  editValue?: string;
  // [NEWDEE] Compact agent-accordion session item options.
  hideIdleDot?: boolean;
  showInlineTime?: boolean;
  hideInfoCard?: boolean;

  // -- Events --
  onClick?: (sessionId: string) => void;
  onEdit?: (sessionId: string, currentName: string) => void;
  onDelete?: (sessionId: string) => void;
  onArchive?: (sessionId: string) => void;
  onPin?: (sessionId: string, pinned: boolean) => void;
  onMove?: (sessionId: string, groupId: string) => void;
  onEditChange?: (value: string) => void;
  onEditSubmit?: () => void;
  onEditCancel?: () => void;
}

const SessionItem: React.FC<SessionItemProps> = ({
  sessionId,
  name,
  updatedAt,
  channelKey,
  channelLabel,
  chatStatus,
  generating,
  unseenResult = false,
  archived,
  pinned = false,
  source = "chat",
  groupId,
  groups = [],
  active,
  disabled,
  editing,
  editValue,
  hideIdleDot = false,
  showInlineTime = false,
  hideInfoCard = false,
  onClick,
  onEdit,
  onDelete,
  onArchive,
  onPin,
  onMove,
  onEditChange,
  onEditSubmit,
  onEditCancel,
}) => {
  const { t, i18n } = useTranslation();
  const { message } = useAppMessage();
  const inputRef = useRef<InputRef>(null);
  const nameViewportRef = useRef<HTMLDivElement>(null);
  const nameTrackRef = useRef<HTMLSpanElement>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoTimeReference, setInfoTimeReference] = useState(Date.now);
  const isComposingRef = useRef(false);

  const syncMarquee = useCallback(() => {
    syncMarqueeElement(nameViewportRef.current, nameTrackRef.current);
  }, []);

  const inProgress = generating === true || chatStatus === "running";
  const isIdle = !inProgress && !!chatStatus;
  const hasUnseenResult = isIdle && unseenResult;
  const statusAriaLabel = inProgress
    ? t("chat.statusInProgress")
    : hasUnseenResult
    ? t("chat.statusUnseenResult", "New result")
    : t("chat.statusIdle");

  const displayName = useMemo(
    () =>
      name.length > MAX_LIST_NAME_CHARS
        ? `${name.slice(0, MAX_LIST_NAME_CHARS)}…`
        : name || t("chat.newChat", "New Chat"),
    [name, t],
  );
  const infoName = useMemo(() => {
    if (hideInfoCard) return "";
    const fallbackName = name || t("chat.newChat", "New Chat");
    return fallbackName.length > MAX_INFO_NAME_CHARS
      ? `${fallbackName.slice(0, MAX_INFO_NAME_CHARS)}…`
      : fallbackName;
  }, [hideInfoCard, name, t]);
  const sessionTime = useMemo(
    () =>
      hideInfoCard
        ? null
        : formatSessionTime(
            updatedAt,
            i18n.resolvedLanguage ?? i18n.language ?? "en",
            infoTimeReference,
          ),
    [
      hideInfoCard,
      i18n.language,
      i18n.resolvedLanguage,
      infoTimeReference,
      updatedAt,
    ],
  );
  const compactTime = useMemo(
    () =>
      showInlineTime
        ? formatCompactSessionTime(
            updatedAt,
            i18n.resolvedLanguage ?? i18n.language ?? "en",
            Date.now(),
          )
        : null,
    [i18n.language, i18n.resolvedLanguage, showInlineTime, updatedAt],
  );

  const fallbackGroupKind =
    source === "cron"
      ? "cron"
      : source === "subagent"
      ? "subagents"
      : "default";
  const sessionGroup = hideInfoCard
    ? undefined
    : groups.find((group) => group.id === groupId) ??
      groups.find((group) => group.kind === fallbackGroupKind);
  const sessionGroupKind = sessionGroup?.kind ?? fallbackGroupKind;
  const sessionGroupLabel = hideInfoCard
    ? ""
    : sessionGroup?.name ??
      (sessionGroupKind === "cron"
        ? t("chat.groups.cron", "Scheduled task conversations")
        : sessionGroupKind === "subagents"
        ? t("chat.groups.subagents", "Conversations with subagents")
        : t("chat.groups.uncategorized", "Uncategorized"));
  const sessionGroupIcon = hideInfoCard ? null : sessionGroupKind === "cron" ? (
    <Clock3 size={15} aria-hidden="true" />
  ) : sessionGroupKind === "subagents" ? (
    <Bot size={15} aria-hidden="true" />
  ) : (
    <Folder size={15} aria-hidden="true" />
  );

  const infoCard = hideInfoCard ? null : (
    <div className={styles.infoCard}>
      <div className={styles.infoHeader}>
        <div className={styles.infoName}>{infoName}</div>
        {sessionTime && (
          <time
            className={styles.infoTime}
            dateTime={sessionTime.iso}
            title={sessionTime.exact}
            aria-label={sessionTime.exact}
          >
            {sessionTime.relative}
          </time>
        )}
      </div>
      <div className={styles.infoRows}>
        {channelKey && (
          <div className={styles.infoRow}>
            <span className={styles.infoIcon}>
              <ChannelIcon channelKey={channelKey} size={18} />
            </span>
            <span>{channelLabel || channelKey}</span>
          </div>
        )}
        <div className={styles.infoRow}>
          <span className={styles.infoIcon}>{sessionGroupIcon}</span>
          <span>{sessionGroupLabel}</span>
        </div>
      </div>
    </div>
  );

  const handleClick = useCallback(() => {
    if (disabled || editing) return;
    onClick?.(sessionId);
  }, [disabled, editing, onClick, sessionId]);

  const handleStartEdit = useCallback(() => {
    onEdit?.(sessionId, name);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [onEdit, sessionId, name]);

  const handleRenameSubmit = useCallback(() => {
    const trimmed = (editValue ?? "").trim();
    if (trimmed && trimmed !== name) {
      onEditSubmit?.();
    } else {
      onEditCancel?.();
    }
  }, [editValue, name, onEditSubmit, onEditCancel]);

  const handleCopySessionId = useCallback(async () => {
    try {
      await copyText(sessionId);
      message.success(t("common.copied", "Copied to clipboard"));
    } catch {
      message.error(t("common.copyFailed", "Failed to copy to clipboard"));
    }
  }, [message, sessionId, t]);

  const handleDropdownOpenChange = useCallback((open: boolean) => {
    setDropdownOpen(open);
    if (open) setInfoOpen(false);
  }, []);

  const handleInfoOpenChange = useCallback(
    (open: boolean) => {
      if (open && dropdownOpen) return;
      setInfoOpen(open);
      if (open) setInfoTimeReference(Date.now());
    },
    [dropdownOpen],
  );

  const dropdownItems = useMemo(
    () => [
      {
        key: "pin",
        icon: pinned ? <PinOff size={15} /> : <Pin size={15} />,
        label: pinned
          ? t("chat.contextMenu.unpin", "Unpin")
          : t("chat.contextMenu.pin", "Pin"),
        onClick: () => onPin?.(sessionId, !pinned),
      },
      {
        key: "rename",
        icon: <Pencil size={15} />,
        label: t("chat.contextMenu.rename", "Rename"),
        onClick: handleStartEdit,
      },
      { type: "divider" as const },
      {
        key: "move",
        icon: <FolderInput size={15} />,
        label: t("chat.contextMenu.moveToGroup", "Move to group"),
        children: groups.map((group) => ({
          key: `move-${group.id}`,
          label: group.name,
          disabled: group.id === groupId,
          onClick: () => onMove?.(sessionId, group.id),
        })),
      },
      {
        key: "copy-id",
        icon: <Copy size={15} />,
        label: t("chat.contextMenu.copyId", "Copy conversation ID"),
        onClick: handleCopySessionId,
      },
      { type: "divider" as const },
      {
        key: "archive",
        icon: <Archive size={15} />,
        label: archived
          ? t("sessions.archive.unaction", "Unarchive")
          : t("sessions.archive.action", "Archive"),
        onClick: () => onArchive?.(sessionId),
      },
      {
        key: "delete",
        icon: <Trash2 size={15} />,
        label: t("chat.contextMenu.delete", "Delete"),
        danger: true,
        onClick: () => onDelete?.(sessionId),
      },
    ],
    [
      archived,
      pinned,
      sessionId,
      t,
      onArchive,
      onPin,
      onDelete,
      groupId,
      groups,
      onMove,
      handleCopySessionId,
      handleStartEdit,
    ],
  );

  const cls = [
    styles.item,
    styles.sidebar,
    showInlineTime ? styles.compactTree : "",
    active ? styles.active : "",
    disabled ? styles.disabled : "",
    editing ? styles.editing : "",
    dropdownOpen ? styles.dropdownOpen : "",
  ]
    .filter(Boolean)
    .join(" ");

  const showStatusSlot =
    !editing && (!hideIdleDot || inProgress || hasUnseenResult);

  const itemContent = (
    <div className={cls} data-pinned={pinned} onPointerEnter={syncMarquee}>
      <div
        className={styles.primary}
        onClick={handleClick}
        onFocus={syncMarquee}
        onKeyDown={(event) => {
          if (
            event.target !== event.currentTarget ||
            event.repeat ||
            event.nativeEvent.isComposing
          ) {
            return;
          }
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            handleClick();
          }
        }}
        role={editing ? undefined : "button"}
        aria-label={editing ? undefined : displayName}
        aria-current={!editing && active ? "page" : undefined}
        aria-disabled={!editing && disabled ? true : undefined}
        tabIndex={editing || disabled ? -1 : 0}
      >
        {showStatusSlot && (
          <span
            className={styles.statusSlot}
            role="img"
            aria-label={statusAriaLabel}
          >
            {inProgress && <span className={styles.runningDot} />}
            {hasUnseenResult && <span className={styles.unseenDot} />}
            {!hideIdleDot && isIdle && !hasUnseenResult && (
              <span className={styles.idleDot} />
            )}
          </span>
        )}

        <div className={styles.content}>
          {editing ? (
            <Input
              ref={inputRef}
              autoFocus
              size="small"
              value={editValue}
              className={styles.renameInput}
              onChange={(e) => onEditChange?.(e.target.value)}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              onPressEnter={(e) => {
                if (!e.nativeEvent.isComposing && !isComposingRef.current) {
                  handleRenameSubmit();
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onEditCancel?.();
                }
              }}
              onBlur={() => {
                setTimeout(() => {
                  if (!isComposingRef.current) {
                    handleRenameSubmit();
                  }
                }, 100);
              }}
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <MarqueeName
              name={displayName}
              viewportRef={nameViewportRef}
              trackRef={nameTrackRef}
            />
          )}
        </div>

        {!editing && pinned && (
          <span
            className={styles.pinMark}
            title={t("chat.group.pinned", "Pinned")}
          >
            <Pin size={11} />
          </span>
        )}
      </div>

      {!editing &&
        (showInlineTime ? (
          <div className={styles.trailingSlot}>
            {compactTime && (
              <span className={styles.inlineTime} aria-hidden="true">
                {compactTime}
              </span>
            )}
            <SessionActions
              items={dropdownItems}
              name={name}
              onOpenChange={handleDropdownOpenChange}
            >
              <button
                type="button"
                aria-label={t("appCenter.moreActions", "More actions")}
                data-press
                className={styles.moreBtn}
                onClick={(e) => e.stopPropagation()}
              >
                <MoreHorizontal size={14} />
              </button>
            </SessionActions>
          </div>
        ) : (
          <SessionActions
            items={dropdownItems}
            name={name}
            onOpenChange={handleDropdownOpenChange}
          >
            <button
              type="button"
              aria-label={t("appCenter.moreActions", "More actions")}
              data-press
              className={styles.moreBtn}
              onClick={(e) => e.stopPropagation()}
            >
              <MoreHorizontal size={14} />
            </button>
          </SessionActions>
        ))}
    </div>
  );

  return (
    <SessionActions
      items={dropdownItems}
      name={name}
      context
      onOpenChange={handleDropdownOpenChange}
    >
      {hideInfoCard ? (
        itemContent
      ) : (
        <Popover
          content={infoCard}
          trigger={["hover", "focus"]}
          placement="rightTop"
          mouseEnterDelay={0.35}
          destroyOnHidden
          classNames={{ root: styles.infoPopover }}
          open={infoOpen}
          onOpenChange={handleInfoOpenChange}
        >
          {itemContent}
        </Popover>
      )}
    </SessionActions>
  );
};

interface FormattedSessionTime {
  exact: string;
  iso: string;
  relative: string;
}

// [NEWDEE] Cache Intl formatters by locale/style so rendering dozens of session rows
// does not construct fresh DateTimeFormat / RelativeTimeFormat objects per row.
const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const relativeFormatterCache = new Map<string, Intl.RelativeTimeFormat>();

function getCachedDateFormatter(
  locale: string,
  key: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const cacheKey = `${locale}::${key}`;
  let formatter = dateFormatterCache.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    dateFormatterCache.set(cacheKey, formatter);
  }
  return formatter;
}

function getCachedRelativeFormatter(
  locale: string,
  key: string,
  options: Intl.RelativeTimeFormatOptions,
): Intl.RelativeTimeFormat {
  const cacheKey = `${locale}::${key}`;
  let formatter = relativeFormatterCache.get(cacheKey);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(locale, options);
    relativeFormatterCache.set(cacheKey, formatter);
  }
  return formatter;
}

// [NEWDEE] Format short trailing session date (HH:mm today, Yesterday, M月D日 this year).
function formatCompactSessionTime(
  value: string | null | undefined,
  locale: string,
  nowTimestamp: number,
): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  const now = new Date(nowTimestamp);
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfTarget = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000);

  if (dayDiff === 0) {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  if (dayDiff === 1) {
    try {
      return getCachedRelativeFormatter(locale, "compact-day", {
        numeric: "auto",
      }).format(-1, "day");
    } catch {
      return locale.startsWith("zh") ? "昨天" : "Yesterday";
    }
  }
  if (date.getFullYear() === now.getFullYear()) {
    return getCachedDateFormatter(locale, "compact-same-year", {
      month: "short",
      day: "numeric",
    }).format(date);
  }
  return getCachedDateFormatter(locale, "compact-other-year", {
    year: "2-digit",
    month: "numeric",
    day: "numeric",
  }).format(date);
}

function formatSessionTime(
  value: string | null | undefined,
  locale: string,
  now: number,
): FormattedSessionTime | null {
  if (!value) return null;

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;

  const deltaMs = date.getTime() - now;
  const absoluteDelta = Math.abs(deltaMs);
  let relativeValue = 0;
  let relativeUnit: Intl.RelativeTimeFormatUnit = "second";

  if (absoluteDelta >= 365 * 24 * 60 * 60 * 1000) {
    relativeValue = Math.round(deltaMs / (365 * 24 * 60 * 60 * 1000));
    relativeUnit = "year";
  } else if (absoluteDelta >= 30 * 24 * 60 * 60 * 1000) {
    relativeValue = Math.round(deltaMs / (30 * 24 * 60 * 60 * 1000));
    relativeUnit = "month";
  } else if (absoluteDelta >= 24 * 60 * 60 * 1000) {
    relativeValue = Math.round(deltaMs / (24 * 60 * 60 * 1000));
    relativeUnit = "day";
  } else if (absoluteDelta >= 60 * 60 * 1000) {
    relativeValue = Math.round(deltaMs / (60 * 60 * 1000));
    relativeUnit = "hour";
  } else if (absoluteDelta >= 60 * 1000) {
    relativeValue = Math.round(deltaMs / (60 * 1000));
    relativeUnit = "minute";
  }

  return {
    exact: getCachedDateFormatter(locale, "exact-medium-short", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date),
    iso: date.toISOString(),
    relative: getCachedRelativeFormatter(locale, "relative-short", {
      numeric: "auto",
      style: "short",
    }).format(relativeValue, relativeUnit),
  };
}

// [NEWDEE] Measure overflow lazily on hover/focus instead of attaching a permanent
// ResizeObserver and synchronous scrollWidth layout read on every mounted row.
function syncMarqueeElement(
  viewport: HTMLDivElement | null,
  track: HTMLSpanElement | null,
) {
  if (!viewport || !track) return;
  const overflow = Math.max(0, track.scrollWidth - viewport.clientWidth);
  if (overflow > 0) {
    const duration = `${Math.max(3, Math.min(12, overflow / 24 + 2.5))}s`;
    track.style.setProperty("--name-marquee-distance", `-${overflow}px`);
    track.style.setProperty("--name-marquee-duration", duration);
    track.classList.add(styles.nameTrackOverflow);
  } else {
    track.classList.remove(styles.nameTrackOverflow);
    track.style.removeProperty("--name-marquee-distance");
    track.style.removeProperty("--name-marquee-duration");
  }
}

interface MarqueeNameProps {
  name: string;
  viewportRef: React.RefObject<HTMLDivElement>;
  trackRef: React.RefObject<HTMLSpanElement>;
}

function MarqueeName({ name, viewportRef, trackRef }: MarqueeNameProps) {
  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    track.classList.remove(styles.nameTrackOverflow);
    track.style.removeProperty("--name-marquee-distance");
    track.style.removeProperty("--name-marquee-duration");
  }, [name, trackRef]);

  return (
    <div ref={viewportRef} className={styles.nameViewport}>
      <span ref={trackRef} className={styles.nameTrack}>
        {name}
      </span>
    </div>
  );
}

export default React.memo(SessionItem);
