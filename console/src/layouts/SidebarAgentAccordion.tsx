import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Input, Tooltip } from "antd";
import type { InputRef } from "antd";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Bot, ChevronRight, Pin, Plus, Search, Settings2 } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAgentStore } from "../stores/agentStore";
import {
  syncSessionsGlobal,
  useSessionListStore,
  type ExtendedSession,
} from "../stores/sessionListStore";
import {
  getBackendId,
  useSessionListData,
  type ExtendedChatSession,
} from "./useSidebarSessionListData";
import { localizeSystemGroups, resolveChatGroupId } from "../utils/chatGroups";
import { useChatGroups } from "../hooks/useChatGroups";
import { useSessionAttention } from "../hooks/useSessionAttention";
import { getSessionIdFromPath } from "../utils/sessionRoute";
import { getChannelLabel } from "../utils/channel";
import { getAgentDisplayName } from "../utils/agentDisplayName";
import {
  isAgentAvailableInChat,
  resolveFallbackAgentId,
} from "../utils/agentVisibility";
import { AgentStatusIndicator } from "../components/AgentStatusIndicator";
import SessionItem from "../components/SessionItem";
import { chatApi } from "../api/modules/chat";
import sessionApi from "../pages/Chat/sessionApi";
import { useAppMessage } from "../hooks/useAppMessage";
import styles from "./sidebarAgentAccordion.module.less";

const DEFAULT_VISIBLE_SESSIONS = 8;

function AccordionCollapsible({
  open,
  children,
}: {
  open: boolean;
  children: React.ReactNode;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (innerRef.current) innerRef.current.inert = !open;
  }, [open]);
  return (
    <div
      className={`${styles.accordionGrid} ${
        open ? styles.accordionGridOpen : ""
      }`}
      aria-hidden={!open}
    >
      <div ref={innerRef} className={styles.accordionInner}>
        {children}
      </div>
    </div>
  );
}

export interface SidebarAgentAccordionProps {
  onNewChat: () => void;
  onSessionClick: (sessionId: string) => void;
}

const SidebarAgentAccordion = React.memo(function SidebarAgentAccordion({
  onNewChat,
  onSessionClick,
}: SidebarAgentAccordionProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { message } = useAppMessage();
  const reducedMotion = useReducedMotion();

  const {
    selectedAgent,
    activeAgent,
    agents,
    setSelectedAgent,
    refreshAgents,
  } = useAgentStore();

  const currentSessionId = getSessionIdFromPath(location.pathname) ?? undefined;

  const [expandedAgentId, setExpandedAgentId] = useState<string | null>(
    selectedAgent,
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showAllByAgent, setShowAllByAgent] = useState<Record<string, boolean>>(
    {},
  );
  // [NEWDEE] Cache last known sessions per agent so repeat switches expand in one
  // continuous motion with zero loading stutter, while first-time loads wait until ready.
  const [cachedSessionsByAgent, setCachedSessionsByAgent] = useState<
    Record<string, ExtendedChatSession[]>
  >({});
  const searchInputRef = useRef<InputRef>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const scrollIdleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (scrollIdleTimerRef.current !== null) {
        window.clearTimeout(scrollIdleTimerRef.current);
      }
    };
  }, []);

  const handleScrollAreaScroll = useCallback(() => {
    const el = scrollAreaRef.current;
    if (!el) return;
    if (el.dataset.scrolling !== "true") {
      el.dataset.scrolling = "true";
    }
    if (scrollIdleTimerRef.current !== null) {
      window.clearTimeout(scrollIdleTimerRef.current);
    }
    scrollIdleTimerRef.current = window.setTimeout(() => {
      scrollIdleTimerRef.current = null;
      if (scrollAreaRef.current) {
        delete scrollAreaRef.current.dataset.scrolling;
      }
    }, 700);
  }, []);

  // Load agent list on mount so agents are populated without top AgentSelector.
  useEffect(() => {
    void refreshAgents().catch((error) => {
      console.error("Failed to load agents:", error);
    });
  }, [refreshAgents]);

  // Guard against a deleted or disabled selectedAgent.
  useEffect(() => {
    if (!agents.length) return;
    const currentAgent = agents.find((agent) => agent.id === selectedAgent);
    const invalidCurrent =
      !currentAgent ||
      !isAgentAvailableInChat(currentAgent) ||
      currentAgent.enabled === false;
    if (!invalidCurrent) return;

    const fallbackId = resolveFallbackAgentId(agents, activeAgent);
    if (!fallbackId || fallbackId === selectedAgent) return;

    setSelectedAgent(fallbackId);
    if (selectedAgent !== "default") {
      if (!currentAgent) {
        message.warning(t("agent.currentAgentDeleted"));
      } else if (
        isAgentAvailableInChat(currentAgent) &&
        !currentAgent.enabled
      ) {
        message.warning(t("agent.currentAgentDisabled"));
      }
    }
  }, [activeAgent, agents, message, selectedAgent, setSelectedAgent, t]);

  // Keep accordion open on external selectedAgent changes or when New Task is triggered.
  useEffect(() => {
    setExpandedAgentId(selectedAgent);
  }, [selectedAgent]);

  useEffect(() => {
    const onNewChatEvent = () => setExpandedAgentId(selectedAgent);
    window.addEventListener("qwenpaw:sidebar-new-chat", onNewChatEvent);
    return () =>
      window.removeEventListener("qwenpaw:sidebar-new-chat", onNewChatEvent);
  }, [selectedAgent]);

  // [NEWDEE] Ordered enabled chat-capable agents: default -> lightweight -> user-pinned -> others.
  const orderedAgents = useMemo(() => {
    const enabled = agents.filter(
      (agent) => agent.enabled !== false && isAgentAvailableInChat(agent),
    );
    const fixedIds = new Set(["default", "lightweight"]);
    const fixed = ["default", "lightweight"]
      .map((id) => enabled.find((agent) => agent.id === id))
      .filter((agent): agent is (typeof enabled)[number] => Boolean(agent));
    const pinned = enabled.filter(
      (agent) => !fixedIds.has(agent.id) && agent.pinned,
    );
    const regular = enabled.filter(
      (agent) => !fixedIds.has(agent.id) && !agent.pinned,
    );
    return [...fixed, ...pinned, ...regular];
  }, [agents]);

  const storeSessionsRaw = useSessionListStore((state) => state.sessions);
  const storeSessions = storeSessionsRaw as ExtendedChatSession[];
  const setSessions = useCallback((sessions: ExtendedChatSession[]) => {
    syncSessionsGlobal(sessions as ExtendedSession[]);
  }, []);

  const { groups: chatGroups } = useChatGroups(true);
  const visibleChatGroups = useMemo(
    () =>
      localizeSystemGroups(chatGroups, {
        default: t("chat.groups.uncategorized", "Uncategorized"),
        cron: t("chat.groups.cron", "Scheduled tasks"),
        subagents: t("chat.groups.subagents", "Subagents"),
      }),
    [chatGroups, t],
  );

  const {
    sortedSessions,
    loading,
    switchingSessionId,
    editingSessionId,
    editValue,
    handleSessionClick,
    handleEditStart,
    handleDelete,
    handleArchiveToggle,
    handlePinToggle,
    handleEditChange,
    handleEditSubmit,
    handleEditCancel,
    refreshSessions,
  } = useSessionListData(storeSessions, setSessions, {
    currentSessionId,
    onSessionClick,
  });

  const unseenSessionIds = useSessionAttention(
    selectedAgent,
    sortedSessions,
    currentSessionId,
  );

  const storeSessionsRef = useRef(storeSessions);
  storeSessionsRef.current = storeSessions;
  const visibleChatGroupsRef = useRef(visibleChatGroups);
  visibleChatGroupsRef.current = visibleChatGroups;

  const handleMove = useCallback(
    async (sessionId: string, groupId: string) => {
      const session = storeSessionsRef.current.find(
        (item) => item.id === sessionId,
      );
      const backendId = session ? getBackendId(session) : null;
      if (!backendId) return;
      try {
        await chatApi.updateChat(backendId, { group_id: groupId });
        await refreshSessions();
        const target = visibleChatGroupsRef.current.find(
          (group) => group.id === groupId,
        );
        message.success(
          t("chat.groups.moveSuccess", "Moved to {{name}}", {
            name: target?.name ?? "",
          }),
        );
      } catch (error) {
        console.error("Failed to move conversation:", error);
        message.error(
          t("chat.groups.moveFailed", "Could not move the conversation"),
        );
      }
    },
    [message, refreshSessions, t],
  );

  // Pinned first, then most recently updated.
  const liveOrderedSessions = useMemo(
    () => [
      ...sortedSessions.filter((session) => session.pinned),
      ...sortedSessions.filter((session) => !session.pinned),
    ],
    [sortedSessions],
  );

  // Sync loaded sessions into per-agent cache once loading finishes.
  useEffect(() => {
    if (loading) return;
    setCachedSessionsByAgent((prev) =>
      prev[selectedAgent] === liveOrderedSessions
        ? prev
        : { ...prev, [selectedAgent]: liveOrderedSessions },
    );
  }, [liveOrderedSessions, loading, selectedAgent]);

  const hasCachedSelected = Object.prototype.hasOwnProperty.call(
    cachedSessionsByAgent,
    selectedAgent,
  );
  const orderedSessions =
    loading && hasCachedSelected
      ? cachedSessionsByAgent[selectedAgent]
      : liveOrderedSessions;
  const isSelectedReadyToExpand = !loading || hasCachedSelected;

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const filteredSessions = useMemo(() => {
    if (!trimmedQuery) return orderedSessions;
    return orderedSessions.filter((session) =>
      (session.name || t("chat.newChat", "New Chat"))
        .toLowerCase()
        .includes(trimmedQuery),
    );
  }, [orderedSessions, t, trimmedQuery]);

  // If the active route session sits deeper than DEFAULT_VISIBLE_SESSIONS, auto-expand so it is visible.
  const activeSessionIndex = useMemo(() => {
    if (!currentSessionId) return -1;
    return filteredSessions.findIndex(
      (session) =>
        session.id === currentSessionId || session.realId === currentSessionId,
    );
  }, [currentSessionId, filteredSessions]);

  useEffect(() => {
    if (activeSessionIndex >= DEFAULT_VISIBLE_SESSIONS) {
      setShowAllByAgent((prev) =>
        prev[selectedAgent] ? prev : { ...prev, [selectedAgent]: true },
      );
    }
  }, [activeSessionIndex, selectedAgent]);

  const handleAgentToggle = useCallback(
    (agentId: string) => {
      if (agentId === selectedAgent) {
        setExpandedAgentId((prev) => (prev === agentId ? null : agentId));
        return;
      }
      if (sessionApi.isSessionSwitching) {
        sessionApi.finishSessionSwitch();
        window.dispatchEvent(new CustomEvent("qwenpaw:sidebar-switch-done"));
      }
      setExpandedAgentId(agentId);
      // Batch resetting a previous agent's /chat/<id> route with setSelectedAgent
      // so ChatPage swaps atomically on /chat without a 2-frame white flash.
      if (location.pathname.startsWith("/chat/")) {
        navigate("/chat", { replace: true });
      }
      setSelectedAgent(agentId);
    },
    [location.pathname, navigate, selectedAgent, setSelectedAgent],
  );

  const handleQuickNewInAgent = useCallback(
    (agentId: string, event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      setExpandedAgentId(agentId);
      if (agentId !== selectedAgent) {
        if (sessionApi.isSessionSwitching) {
          sessionApi.finishSessionSwitch();
          window.dispatchEvent(new CustomEvent("qwenpaw:sidebar-switch-done"));
        }
        const onChatPage = location.pathname.startsWith("/chat");
        setSelectedAgent(agentId);
        if (!onChatPage) {
          sessionStorage.setItem("qwenpaw_pending_new_chat", "1");
          navigate("/chat");
        }
        return;
      }
      onNewChat();
    },
    [location.pathname, navigate, onNewChat, selectedAgent, setSelectedAgent],
  );

  const handleToggleSearch = useCallback(() => {
    setSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        setExpandedAgentId(selectedAgent);
        window.setTimeout(() => searchInputRef.current?.focus(), 60);
      } else {
        setSearchQuery("");
      }
      return next;
    });
  }, [selectedAgent]);

  const springTransition = reducedMotion
    ? { duration: 0 }
    : { type: "spring" as const, stiffness: 420, damping: 38 };

  return (
    <section
      className={styles.container}
      aria-label={t("sidebar.agentsSection", "智能体")}
    >
      <div className={styles.sectionHeader}>
        <span className={styles.sectionTitle}>
          {t("sidebar.agentsSection", "智能体")}
        </span>
        <div className={styles.sectionActions}>
          <Tooltip
            title={t("chat.sessionPanel.searchConversations", "搜索对话")}
            mouseEnterDelay={0.4}
          >
            <button
              type="button"
              data-press
              className={`${styles.sectionActionBtn} ${
                searchOpen ? styles.sectionActionBtnActive : ""
              }`}
              aria-label={t(
                "chat.sessionPanel.searchConversations",
                "搜索对话",
              )}
              aria-expanded={searchOpen}
              onClick={handleToggleSearch}
            >
              <Search size={14} />
            </button>
          </Tooltip>
          <Tooltip
            title={t("agent.management", "智能体管理")}
            mouseEnterDelay={0.4}
          >
            <button
              type="button"
              data-press
              className={styles.sectionActionBtn}
              aria-label={t("agent.management", "智能体管理")}
              onClick={() => navigate("/agents")}
            >
              <Settings2 size={14} />
            </button>
          </Tooltip>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {searchOpen && (
          <motion.div
            key="agent-session-search"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={springTransition}
            className={styles.searchCollapse}
          >
            <div className={styles.searchBox}>
              <Input
                ref={searchInputRef}
                size="small"
                allowClear
                value={searchQuery}
                placeholder={t(
                  "chat.sessionPanel.searchConversations",
                  "搜索对话...",
                )}
                className={styles.searchInput}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setSearchQuery("");
                    setSearchOpen(false);
                  }
                }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div
        ref={scrollAreaRef}
        className={styles.scrollArea}
        onScroll={handleScrollAreaScroll}
      >
        {orderedAgents.map((agent) => {
          const agentName = getAgentDisplayName(agent, t);
          const isSelected = agent.id === selectedAgent;
          const isExpanded = expandedAgentId === agent.id && isSelected;
          const showAccordionBody = isExpanded && isSelectedReadyToExpand;
          const agentSessions = isSelected
            ? orderedSessions
            : cachedSessionsByAgent[agent.id];
          const hasAgentData = isSelected
            ? isSelectedReadyToExpand
            : agentSessions !== undefined;
          const agentFilteredSessions = isSelected
            ? filteredSessions
            : agentSessions ?? [];
          const showAll =
            (isSelected && Boolean(trimmedQuery)) ||
            Boolean(showAllByAgent[agent.id]);
          const visibleSessions = showAll
            ? agentFilteredSessions
            : agentFilteredSessions.slice(0, DEFAULT_VISIBLE_SESSIONS);
          const hiddenCount = Math.max(
            0,
            agentFilteredSessions.length - visibleSessions.length,
          );

          return (
            <div key={agent.id} className={styles.agentGroup}>
              <div
                className={`${styles.agentRow} ${
                  isSelected ? styles.agentRowSelected : ""
                } ${showAccordionBody ? styles.agentRowExpanded : ""}`}
              >
                <button
                  type="button"
                  className={styles.agentToggle}
                  aria-label={agentName}
                  aria-expanded={isExpanded}
                  onClick={() => handleAgentToggle(agent.id)}
                >
                  <span className={styles.agentIconWrap}>
                    <Bot
                      size={16}
                      className={
                        isSelected ? styles.folderIconOpen : styles.folderIcon
                      }
                      aria-hidden="true"
                    />
                    <span className={styles.statusBadge}>
                      <AgentStatusIndicator
                        status={agent.startup_status}
                        enabled={agent.enabled}
                      />
                    </span>
                  </span>
                  <span className={styles.agentName}>{agentName}</span>
                  {agent.pinned &&
                    agent.id !== "default" &&
                    agent.id !== "lightweight" && (
                      <Pin
                        size={11}
                        className={styles.agentPinIcon}
                        aria-hidden="true"
                      />
                    )}
                </button>

                <div className={styles.agentTrailing}>
                  <Tooltip
                    title={t(
                      "sidebar.newTaskInAgent",
                      `在 ${agentName} 下新建任务`,
                      { name: agentName },
                    )}
                    mouseEnterDelay={0.4}
                  >
                    <button
                      type="button"
                      data-press
                      className={styles.quickNewBtn}
                      aria-label={t(
                        "sidebar.newTaskInAgent",
                        `在 ${agentName} 下新建任务`,
                        { name: agentName },
                      )}
                      onClick={(event) =>
                        handleQuickNewInAgent(agent.id, event)
                      }
                    >
                      <Plus size={14} />
                    </button>
                  </Tooltip>
                  <span
                    className={`${styles.chevronWrap} ${
                      showAccordionBody ? styles.chevronOpen : ""
                    }`}
                    aria-hidden="true"
                    onClick={() => handleAgentToggle(agent.id)}
                  >
                    <ChevronRight size={14} />
                  </span>
                </div>
              </div>

              <AccordionCollapsible open={showAccordionBody}>
                {hasAgentData && (
                  <div className={styles.sessionTree}>
                    {(agentSessions?.length ?? 0) === 0 && (
                      <div className={styles.emptyText}>
                        {t("chat.sessionPanel.noConversations", "暂无对话")}
                      </div>
                    )}

                    {(agentSessions?.length ?? 0) > 0 &&
                      agentFilteredSessions.length === 0 && (
                        <div className={styles.emptyText}>
                          {t(
                            "chat.sessionPanel.noMatchingConversations",
                            "无匹配对话",
                          )}
                        </div>
                      )}

                    {visibleSessions.map((session) => {
                      const channelKey = session.channel?.trim() || "";
                      const channelLabel = channelKey
                        ? getChannelLabel(channelKey, t)
                        : undefined;
                      const isEditing =
                        isSelected && editingSessionId === session.id;
                      const groupId = resolveChatGroupId(session);
                      const effectiveActiveSessionId =
                        switchingSessionId ?? currentSessionId;
                      const isActiveSession =
                        isSelected &&
                        (Boolean(switchingSessionId) ||
                          location.pathname.startsWith("/chat")) &&
                        (session.id === effectiveActiveSessionId ||
                          (!!effectiveActiveSessionId &&
                            session.realId === effectiveActiveSessionId));

                      return (
                        <SessionItem
                          key={session.id}
                          sessionId={session.id!}
                          name={session.name || t("chat.newChat", "New Chat")}
                          updatedAt={session.updatedAt ?? session.createdAt}
                          channelKey={channelKey || undefined}
                          channelLabel={channelLabel}
                          chatStatus={session.status}
                          generating={session.generating}
                          unseenResult={
                            isSelected && unseenSessionIds.has(session.id)
                          }
                          archived={session.archived}
                          pinned={session.pinned}
                          source={session.source}
                          groupId={groupId}
                          groups={visibleChatGroups}
                          active={isActiveSession}
                          disabled={false}
                          editing={isEditing}
                          editValue={isEditing ? editValue : undefined}
                          hideIdleDot
                          showInlineTime
                          hideInfoCard
                          onClick={handleSessionClick}
                          onEdit={handleEditStart}
                          onDelete={handleDelete}
                          onArchive={handleArchiveToggle}
                          onPin={handlePinToggle}
                          onMove={handleMove}
                          onEditChange={handleEditChange}
                          onEditSubmit={handleEditSubmit}
                          onEditCancel={handleEditCancel}
                        />
                      );
                    })}

                    {hiddenCount > 0 && (
                      <button
                        type="button"
                        className={styles.moreSessionsBtn}
                        onClick={() =>
                          setShowAllByAgent((prev) => ({
                            ...prev,
                            [agent.id]: true,
                          }))
                        }
                      >
                        {t(
                          "sidebar.showMoreSessions",
                          `查看更多 (${hiddenCount})`,
                          { count: hiddenCount },
                        )}
                      </button>
                    )}

                    {hiddenCount === 0 &&
                      !(isSelected && trimmedQuery) &&
                      agentFilteredSessions.length >
                        DEFAULT_VISIBLE_SESSIONS && (
                        <button
                          type="button"
                          className={styles.moreSessionsBtn}
                          onClick={() =>
                            setShowAllByAgent((prev) => ({
                              ...prev,
                              [agent.id]: false,
                            }))
                          }
                        >
                          {t("sidebar.collapseSessions", "收起部分")}
                        </button>
                      )}
                  </div>
                )}
              </AccordionCollapsible>
            </div>
          );
        })}
      </div>
    </section>
  );
});

export default SidebarAgentAccordion;
