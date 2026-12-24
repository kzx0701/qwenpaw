import React, {
  cloneElement,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useReducedMotion } from "motion/react";
import { ArrowLeft, Check, ChevronRight, Folder } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useIsMobile } from "../../hooks/useIsMobile";
import styles from "./sessionActions.module.less";

const BottomSheet = lazy(() => import("../interaction/BottomSheet"));

const VIEWPORT_PADDING = 8;
const ANCHOR_GAP = 6;
const EXIT_FALLBACK_MS = 220;

type Action = {
  key?: string;
  type?: "divider";
  icon?: ReactNode;
  label?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children?: Action[];
};

type AnchorRect = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  fromPoint?: boolean;
};

/**
 * [NEWDEE] Clean single-layer portal action menu without Ant Design Popover /
 * workspace.css backdrop-filter wrappers, ensuring silky GPU enter/exit fades.
 */
export default function SessionActions({
  children,
  items,
  name,
  context = false,
  onOpenChange,
}: {
  children: ReactElement;
  items: Action[];
  name: string;
  context?: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const mobile = useIsMobile();
  const reduced = useReducedMotion();
  const { t } = useTranslation();

  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [groupPage, setGroupPage] = useState(false);
  const [position, setPosition] = useState<{
    top: number;
    left: number;
    origin: string;
  }>({ top: 0, left: 0, origin: "top right" });

  const anchorRef = useRef<AnchorRect | null>(null);
  const triggerElRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const restoreFocusRef = useRef(false);
  const closingRef = useRef(false);
  const openRafRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (openRafRef.current !== null) {
      cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const finishClose = useCallback(() => {
    clearTimers();
    closingRef.current = false;
    setMounted(false);
    setGroupPage(false);
    onOpenChange(false);
    if (restoreFocusRef.current) {
      restoreFocusRef.current = false;
      previousFocusRef.current?.focus({ preventScroll: true });
    }
  }, [clearTimers, onOpenChange]);

  const closeMenu = useCallback(
    (opts?: { restoreFocus?: boolean }) => {
      if (!mounted && !open) return;
      clearTimers();
      closingRef.current = true;
      restoreFocusRef.current = Boolean(opts?.restoreFocus);
      setOpen(false);
      if (reduced || mobile) {
        finishClose();
      } else {
        closeTimerRef.current = window.setTimeout(
          finishClose,
          EXIT_FALLBACK_MS,
        );
      }
    },
    [clearTimers, finishClose, mobile, mounted, open, reduced],
  );

  const openMenu = useCallback(
    (anchor: AnchorRect, triggerEl: HTMLElement | null) => {
      clearTimers();
      closingRef.current = false;
      restoreFocusRef.current = false;
      anchorRef.current = anchor;
      triggerElRef.current = triggerEl;
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setGroupPage(false);
      setMounted(true);
      onOpenChange(true);
      if (reduced || mobile) {
        setOpen(true);
      } else {
        openRafRef.current = requestAnimationFrame(() => {
          openRafRef.current = null;
          setOpen(true);
        });
      }
    },
    [clearTimers, mobile, onOpenChange, reduced],
  );

  // Measure actual rendered menu dimensions synchronously before paint so it
  // lands on the exact final pixel and auto-flips upward near the bottom edge.
  useLayoutEffect(() => {
    if (!mounted || mobile) return;
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!anchor || !panel) return;

    const width = panel.offsetWidth || 188;
    const height = panel.offsetHeight || 220;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = anchor.fromPoint ? anchor.left : anchor.right - width;
    left = Math.max(
      VIEWPORT_PADDING,
      Math.min(left, vw - width - VIEWPORT_PADDING),
    );

    const spaceBelow = vh - anchor.bottom - ANCHOR_GAP - VIEWPORT_PADDING;
    const spaceAbove = anchor.top - ANCHOR_GAP - VIEWPORT_PADDING;
    const flipUp = spaceBelow < height && spaceAbove > spaceBelow;

    const top = flipUp
      ? Math.max(VIEWPORT_PADDING, anchor.top - height - ANCHOR_GAP)
      : Math.min(
          vh - height - VIEWPORT_PADDING,
          anchor.bottom + (anchor.fromPoint ? 0 : ANCHOR_GAP),
        );

    const horizontalOrigin = anchor.fromPoint ? "left" : "right";
    const verticalOrigin = flipUp ? "bottom" : "top";
    setPosition({
      top,
      left,
      origin: `${verticalOrigin} ${horizontalOrigin}`,
    });
  }, [mounted, mobile, groupPage]);

  // Dismiss on outside pointerdown, Escape, window resize, or external scroll.
  useEffect(() => {
    if (!mounted || mobile) return;

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (!context && triggerElRef.current?.contains(target)) return;
      closeMenu();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeMenu({ restoreFocus: true });
      }
    };

    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && panelRef.current?.contains(target)) return;
      closeMenu();
    };

    const onResize = () => closeMenu();

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [closeMenu, context, mobile, mounted]);

  useEffect(() => {
    if (!open || !groupPage) return;
    const frame = requestAnimationFrame(() => {
      panelRef.current
        ?.querySelector<HTMLButtonElement>(
          'button[role="menuitem"]:not(:disabled)',
        )
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, groupPage]);

  const handlePanelTransitionEnd = useCallback(
    (event: React.TransitionEvent<HTMLDivElement>) => {
      if (
        !closingRef.current ||
        event.target !== event.currentTarget ||
        event.propertyName !== "opacity"
      ) {
        return;
      }
      finishClose();
    },
    [finishClose],
  );

  const actions = items.filter((item) => item.key || item.type === "divider");
  const move = actions.find((item) => item.key === "move");
  const entries = groupPage ? move?.children ?? [] : actions;

  const menuContent = (
    <div className={styles.card} onClick={(event) => event.stopPropagation()}>
      {groupPage && (
        <header className={styles.heading} data-group="true">
          <button
            type="button"
            data-press
            aria-label={t("common.back", "Back")}
            onClick={() => setGroupPage(false)}
          >
            <ArrowLeft size={14} />
          </button>
          <span>{move?.label}</span>
        </header>
      )}
      <div
        key={groupPage ? "groups" : "actions"}
        role="menu"
        aria-label={groupPage ? move?.label : name}
        className={groupPage ? styles.groups : styles.actions}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            closeMenu({ restoreFocus: true });
            return;
          }
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key))
            return;
          event.preventDefault();
          const buttons = [
            ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
              "button:not(:disabled)",
            ),
          ];
          const current = buttons.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
              ? buttons.length - 1
              : (current +
                  (event.key === "ArrowUp" ? -1 : 1) +
                  buttons.length) %
                buttons.length;
          buttons[next]?.focus();
        }}
      >
        {entries.map((item, index) => {
          if (item.type === "divider") {
            return (
              <div
                key={`divider-${index}`}
                role="separator"
                className={styles.divider}
              />
            );
          }
          return (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={`${styles.action} ${item.danger ? styles.danger : ""}`}
              onClick={(event) => {
                event.stopPropagation();
                if (item.children) {
                  setGroupPage(true);
                  return;
                }
                closeMenu();
                item.onClick?.();
              }}
            >
              <span className={styles.actionIcon} aria-hidden="true">
                {item.icon ?? <Folder size={15} />}
              </span>
              <span className={styles.actionLabel}>{item.label}</span>
              {item.children && (
                <ChevronRight
                  size={13}
                  className={styles.trailingIcon}
                  aria-hidden="true"
                />
              )}
              {item.disabled && (
                <Check
                  size={14}
                  className={styles.trailingIcon}
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
        {groupPage && !entries.length && (
          <p className={styles.emptyText}>
            {t("chat.group.noGroups", "No groups yet")}
          </p>
        )}
      </div>
    </div>
  );

  const childProps = children.props as {
    onClick?: (event: ReactMouseEvent<HTMLElement>) => void;
    onContextMenu?: (event: ReactMouseEvent<HTMLElement>) => void;
  };

  const triggerNode = context
    ? cloneElement(children, {
        onContextMenu: (event: ReactMouseEvent<HTMLElement>) => {
          childProps.onContextMenu?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          openMenu(
            {
              left: event.clientX,
              right: event.clientX,
              top: event.clientY,
              bottom: event.clientY,
              fromPoint: true,
            },
            event.currentTarget,
          );
        },
      })
    : cloneElement(children, {
        onClick: (event: ReactMouseEvent<HTMLElement>) => {
          childProps.onClick?.(event);
          if (open && !closingRef.current) {
            closeMenu();
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          openMenu(
            {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
            },
            event.currentTarget,
          );
        },
      });

  return (
    <>
      {triggerNode}
      {!mobile &&
        mounted &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={panelRef}
            className={`${styles.portalPanel} ${
              open ? styles.portalPanelOpen : ""
            }`}
            style={{
              top: position.top,
              left: position.left,
              transformOrigin: position.origin,
            }}
            onTransitionEnd={handlePanelTransitionEnd}
            onClick={(event) => event.stopPropagation()}
          >
            {menuContent}
          </div>,
          document.body,
        )}
      {mobile && mounted && (
        <Suspense fallback={null}>
          <BottomSheet
            open={open}
            onOpenChange={(next) => {
              if (!next) closeMenu();
            }}
            title={name}
            onCloseFocus={finishClose}
          >
            {menuContent}
          </BottomSheet>
        </Suspense>
      )}
    </>
  );
}
