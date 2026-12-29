import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronUp, RefreshCw } from "lucide-react";

import {
  enterpriseHubApi,
  type ConversationUsageResult,
  type TurnScope,
} from "../../api/modules/enterpriseHub";
import { providerApi } from "../../api/modules/provider";
import { HubModeContext } from "../../contexts/HubModeContext";
import {
  getCurrentSessionId,
  getSelectedAgentId,
} from "../../plugins/hostSdk/hooks";
import { creditMicros, formatCredits } from "./credits";
import {
  ENTERPRISE_TURNS_STORAGE_KEY,
  accountingFromResponse,
  getLatestEnterpriseSubmission,
  sumCharged,
} from "./turnAttribution";
import styles from "./TurnCredits.module.less";

export { accountingFromResponse, sumCharged };

const SETTLED_CREDITS_STORAGE_KEY = "newdee-enterprise-hub-settled-v1";
const ACTIVE_SCOPE_POLL_MS = 2500;
const POST_END_SCOPE_POLL_MS = 1000;
const MAX_ACTIVE_SCOPE_POLLS = 600;
const MAX_POST_END_SCOPE_POLLS = 10;
const ACTIVE_USAGE_POLL_MS = 2500;
const SETTLEMENT_USAGE_POLL_MS = 2000;
const MAX_SETTLEMENT_POLLS = 15;
const ERROR_RETRY_MS = 3000;
const MAX_ERROR_RETRIES = 3;

type CreditState = {
  charged?: string;
  requests?: number;
  status: "settling" | "settled" | "delayed" | "error";
};

function sumRequests(results: ConversationUsageResult[]): number | undefined {
  let total = 0;
  let seen = false;
  for (const item of results) {
    if (typeof item.requests === "number" && Number.isFinite(item.requests)) {
      total += item.requests;
      seen = true;
    }
  }
  return seen ? total : undefined;
}

type TokenSummary = {
  providerId?: string;
  modelName?: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
};

function readResponseItems(data: unknown): Array<{ type?: unknown }> {
  if (!data || typeof data !== "object") return [];
  const record = data as { output?: unknown; messages?: unknown };
  const raw = Array.isArray(record.output)
    ? record.output
    : Array.isArray(record.messages)
      ? record.messages
      : [];
  return raw.filter(
    (item): item is { type?: unknown } =>
      Boolean(item) && typeof item === "object",
  );
}

function isFailedResponse(data: unknown): boolean {
  if (!data || typeof data !== "object") return false;
  const record = data as { status?: unknown; error?: unknown };
  if (String(record.status || "").toLowerCase() === "failed") return true;
  if (record.error) return true;
  return readResponseItems(data).some(
    (item) => String(item.type || "").toLowerCase() === "error",
  );
}

function hasNonErrorOutput(data: unknown): boolean {
  return readResponseItems(data).some((item) => {
    const type = String(item.type || "").toLowerCase();
    return type !== "error" && type !== "heartbeat";
  });
}

function readUsageSummary(data: unknown): TokenSummary {
  if (!data || typeof data !== "object") return {};
  const usage = (data as { usage?: Record<string, unknown> }).usage;
  if (!usage || typeof usage !== "object") return {};
  const readNum = (k: string) => {
    const val = usage[k];
    return typeof val === "number" && Number.isFinite(val) && val > 0
      ? val
      : undefined;
  };
  const providerId =
    typeof usage.provider_id === "string" && usage.provider_id.trim()
      ? usage.provider_id.trim()
      : undefined;
  const modelName =
    typeof usage.model_name === "string" && usage.model_name.trim()
      ? usage.model_name.trim()
      : undefined;
  return {
    providerId,
    modelName,
    promptTokens: readNum("prompt_tokens"),
    completionTokens: readNum("completion_tokens"),
    totalTokens: readNum("total_tokens"),
  };
}

let modelDisplayMapCache: Map<string, string> | null = null;
let modelDisplayMapPromise: Promise<Map<string, string>> | null = null;

export function clearTurnCreditsModelCache(): void {
  modelDisplayMapCache = null;
  modelDisplayMapPromise = null;
}

function lookupModelDisplayName(
  map: Map<string, string> | null,
  providerId?: string,
  modelId?: string,
): string | undefined {
  if (!map || !modelId) return undefined;
  if (providerId) {
    const scoped = map.get(`${providerId}:${modelId}`);
    if (scoped) return scoped;
  }
  return map.get(modelId);
}

async function loadModelDisplayMap(): Promise<Map<string, string>> {
  if (modelDisplayMapCache) return modelDisplayMapCache;
  if (modelDisplayMapPromise) return modelDisplayMapPromise;
  modelDisplayMapPromise = providerApi
    .listProviders()
    .then((providers) => {
      const map = new Map<string, string>();
      for (const provider of providers || []) {
        const models = [
          ...(provider.models || []),
          ...(provider.extra_models || []),
        ];
        for (const model of models) {
          if (model?.id && model?.name) {
            map.set(`${provider.id}:${model.id}`, model.name);
            if (!map.has(model.id)) {
              map.set(model.id, model.name);
            }
          }
        }
      }
      if (map.size > 0) {
        modelDisplayMapCache = map;
      }
      return map;
    })
    .catch(() => new Map<string, string>())
    .finally(() => {
      modelDisplayMapPromise = null;
    });
  return modelDisplayMapPromise;
}

function readTurnHistory(): Record<string, TurnScope> {
  try {
    return JSON.parse(
      localStorage.getItem(ENTERPRISE_TURNS_STORAGE_KEY) || "{}",
    ) as Record<string, TurnScope>;
  } catch {
    return {};
  }
}

function writeTurnHistory(history: Record<string, TurnScope>): void {
  try {
    localStorage.setItem(ENTERPRISE_TURNS_STORAGE_KEY, JSON.stringify(history));
  } catch {
    /* storage may be full or unavailable */
  }
}

function settledKey(conversationKey?: string, turnId?: string): string {
  return conversationKey && turnId ? `${conversationKey}:${turnId}` : "";
}

function readSettledCredit(key: string): string | undefined {
  if (!key) return undefined;
  try {
    const raw = JSON.parse(
      localStorage.getItem(SETTLED_CREDITS_STORAGE_KEY) || "{}",
    ) as Record<string, string>;
    return typeof raw[key] === "string" ? raw[key] : undefined;
  } catch {
    return undefined;
  }
}

function writeSettledCredit(key: string, charged: string): void {
  if (!key || !charged) return;
  try {
    const raw = JSON.parse(
      localStorage.getItem(SETTLED_CREDITS_STORAGE_KEY) || "{}",
    ) as Record<string, string>;
    raw[key] = charged;
    const trimmed = Object.fromEntries(Object.entries(raw).slice(-500));
    localStorage.setItem(SETTLED_CREDITS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    /* storage may be full or unavailable */
  }
}

export function EnterpriseTurnCredits({
  data,
  isLast,
}: {
  data: any;
  isLast?: boolean;
}) {
  const hubMode = useContext(HubModeContext);
  const { i18n } = useTranslation();
  const locale = i18n?.language || "zh";
  const zh = locale.startsWith("zh");
  const reducedMotion = Boolean(useReducedMotion());

  const responseAccounting = hubMode ? null : accountingFromResponse(data);
  const submissionsRef = useRef<Map<string, string>>(new Map());
  const claimedSubmissionsRef = useRef<Set<string>>(new Set());
  const latestSubmission = getLatestEnterpriseSubmission(
    getSelectedAgentId(),
    getCurrentSessionId(),
  );
  const ended = [
    "completed",
    "failed",
    "canceled",
    "cancelled",
    "interrupted",
  ].includes(String(data?.status || "").toLowerCase());
  const failed = isFailedResponse(data);
  const usageSummary = readUsageSummary(data);
  const hasTokenUsage = Boolean(
    usageSummary.promptTokens ||
      usageSummary.completionTokens ||
      usageSummary.totalTokens,
  );
  const hasPartialActivity = hasNonErrorOutput(data) || hasTokenUsage;

  if (
    !hubMode &&
    !responseAccounting &&
    !(failed && !hasPartialActivity) &&
    isLast &&
    data?.id &&
    latestSubmission &&
    !submissionsRef.current.has(data.id) &&
    !claimedSubmissionsRef.current.has(latestSubmission)
  ) {
    submissionsRef.current.set(data.id, latestSubmission);
    claimedSubmissionsRef.current.add(latestSubmission);
  }
  const submission = data?.id
    ? submissionsRef.current.get(data.id)
    : undefined;

  const [resolved, setResolved] = useState<TurnScope | null>(() =>
    data?.id ? readTurnHistory()[data.id] || null : null,
  );
  const resolvedRef = useRef<TurnScope | null>(resolved);
  resolvedRef.current = resolved;
  const [scopeEndedFallback, setScopeEndedFallback] = useState(false);

  useEffect(() => {
    setScopeEndedFallback(false);
  }, [submission]);

  const hasResponseAccounting = Boolean(responseAccounting);

  useEffect(() => {
    if (
      hubMode ||
      !submission ||
      hasResponseAccounting ||
      (failed && !hasPartialActivity)
    ) {
      return undefined;
    }
    const currentResolved = resolvedRef.current;
    if (
      currentResolved &&
      currentResolved.turn_id === submission &&
      !currentResolved.running_calls &&
      !currentResolved.running_turns
    ) {
      return undefined;
    }

    let active = true;
    let activeAttempts = 0;
    let postEndAttempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const scheduleNext = (delay: number) => {
      if (active) {
        timer = setTimeout(() => void poll(), delay);
      }
    };

    const poll = async () => {
      try {
        const value = await enterpriseHubApi.getTurnScope(submission);
        if (!active) return;
        setResolved(value);

        const scopeFinished = !value.running_calls && !value.running_turns;
        if (scopeFinished) {
          setScopeEndedFallback(false);
          if (
            data?.id &&
            value.hub_bindings?.length &&
            value.calls?.length
          ) {
            const history = readTurnHistory();
            history[data.id] = {
              ...value,
              running_turns: 0,
              running_calls: 0,
            };
            const trimmed = Object.fromEntries(
              Object.entries(history).slice(-500),
            );
            writeTurnHistory(trimmed);
          }
          return;
        }

        if (!ended) {
          if (++activeAttempts < MAX_ACTIVE_SCOPE_POLLS) {
            scheduleNext(ACTIVE_SCOPE_POLL_MS);
          }
        } else if (++postEndAttempts < MAX_POST_END_SCOPE_POLLS) {
          scheduleNext(POST_END_SCOPE_POLL_MS);
        } else {
          setScopeEndedFallback(true);
        }
      } catch {
        if (!active) return;
        if (!ended) {
          if (++activeAttempts < 60) {
            scheduleNext(2000);
          }
        } else if (++postEndAttempts < 5) {
          scheduleNext(POST_END_SCOPE_POLL_MS);
        } else {
          setScopeEndedFallback(true);
        }
      }
    };

    void poll();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [
    data?.id,
    ended,
    failed,
    hasPartialActivity,
    hasResponseAccounting,
    hubMode,
    submission,
  ]);

  const scope = hubMode ? null : responseAccounting || resolved;
  const scopeRef = useRef<TurnScope | null>(scope);
  scopeRef.current = scope;
  const bindings = scope?.hub_bindings || [];
  const hasEnterpriseCalls =
    Boolean(responseAccounting) || Boolean(scope?.calls?.length);
  const turnActive =
    !ended &&
    !scopeEndedFallback &&
    Boolean(scope?.running_calls || scope?.running_turns);
  const identity = JSON.stringify([
    scope?.conversation_key,
    scope?.turn_id,
    bindings,
  ]);
  const cacheKey = settledKey(scope?.conversation_key, scope?.turn_id);
  const cachedSettled =
    !hubMode && !turnActive && hasEnterpriseCalls
      ? readSettledCredit(cacheKey)
      : undefined;

  const [state, setState] = useState<CreditState>(() =>
    cachedSettled
      ? { charged: cachedSettled, status: "settled" }
      : { status: "settling" },
  );
  const [retry, setRetry] = useState(0);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [resolvedModelName, setResolvedModelName] = useState<
    string | undefined
  >(undefined);
  const [receiptPos, setReceiptPos] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    placeAbove: boolean;
  } | null>(null);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const lastIdentityRef = useRef<string>("");

  useEffect(() => {
    if (!receiptOpen || !usageSummary.modelName) return undefined;
    const cached = lookupModelDisplayName(
      modelDisplayMapCache,
      usageSummary.providerId,
      usageSummary.modelName,
    );
    if (cached) {
      setResolvedModelName(cached);
      return undefined;
    }
    let mounted = true;
    void loadModelDisplayMap().then((map) => {
      if (!mounted) return;
      const found = lookupModelDisplayName(
        map,
        usageSummary.providerId,
        usageSummary.modelName,
      );
      if (found) {
        setResolvedModelName(found);
      }
    });
    return () => {
      mounted = false;
    };
  }, [receiptOpen, usageSummary.modelName, usageSummary.providerId]);

  const syncReceiptPosition = useCallback(() => {
    const el = anchorRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    let visibleTop = 0;
    let parent = el.parentElement;
    while (parent && parent !== document.body) {
      const overflowY = window.getComputedStyle(parent).overflowY;
      if (overflowY === "auto" || overflowY === "scroll") {
        visibleTop = Math.max(visibleTop, parent.getBoundingClientRect().top);
        break;
      }
      parent = parent.parentElement;
    }
    const cardWidth = 256;
    const left = Math.min(
      Math.max(12, rect.left),
      Math.max(12, window.innerWidth - cardWidth - 12),
    );
    const placeAbove = rect.top - visibleTop >= 210;
    setReceiptPos(
      placeAbove
        ? {
            left,
            bottom: Math.max(12, window.innerHeight - rect.top + 8),
            placeAbove: true,
          }
        : {
            left,
            top: Math.min(window.innerHeight - 12, rect.bottom + 8),
            placeAbove: false,
          },
    );
  }, []);

  useLayoutEffect(() => {
    if (!receiptOpen) return;
    syncReceiptPosition();
  }, [receiptOpen, syncReceiptPosition]);

  useEffect(() => {
    if (!receiptOpen) return undefined;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        anchorRef.current?.contains(target) ||
        cardRef.current?.contains(target)
      ) {
        return;
      }
      setReceiptOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setReceiptOpen(false);
      }
    };
    const handleResize = () => {
      syncReceiptPosition();
    };
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (
        target instanceof Node &&
        cardRef.current &&
        cardRef.current.contains(target)
      ) {
        return;
      }
      if (
        target === document ||
        (target instanceof Node &&
          anchorRef.current &&
          target.contains(anchorRef.current))
      ) {
        setReceiptOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [receiptOpen, syncReceiptPosition]);

  useEffect(() => {
    const activeScope = scopeRef.current;
    const activeBindings = activeScope?.hub_bindings || [];
    if (
      hubMode ||
      !activeScope ||
      !activeBindings.length ||
      !hasEnterpriseCalls ||
      (failed && !hasPartialActivity)
    ) {
      return undefined;
    }

    const activeCacheKey = settledKey(
      activeScope.conversation_key,
      activeScope.turn_id,
    );
    const hit = !turnActive ? readSettledCredit(activeCacheKey) : undefined;
    if (hit && retry === 0) {
      lastIdentityRef.current = identity;
      setState({ charged: hit, status: "settled" });
      return undefined;
    }

    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settlementAttempts = 0;
    let errorAttempts = 0;

    if (lastIdentityRef.current !== identity) {
      lastIdentityRef.current = identity;
      setState({ status: "settling" });
    } else {
      setState((prev) => ({
        charged: prev.charged,
        status: prev.status === "settled" ? "settled" : "settling",
      }));
    }

    const load = async () => {
      try {
        const results = await Promise.all(
          activeBindings.map((binding) =>
            enterpriseHubApi.getConversationUsage({
              conversation_key: activeScope.conversation_key,
              turn_id: activeScope.turn_id,
              hub_id: binding.hub_id,
              user_id: binding.user_id,
            }),
          ),
        );
        const charged = sumCharged(results);
        const requests = sumRequests(results);
        if (!active) return;
        errorAttempts = 0;

        const remotePending = results.some(
          (r) => (r.pending_requests ?? 0) > 0,
        );
        const hasRequests = results.some((r) => (r.requests ?? 0) > 0);
        const displayCharged =
          hasRequests || charged !== "0.000000" ? charged : undefined;

        if (turnActive) {
          setState((prev) => ({
            charged: displayCharged ?? prev.charged,
            requests: requests ?? prev.requests,
            status: "settling",
          }));
          timer = setTimeout(() => void load(), ACTIVE_USAGE_POLL_MS);
          return;
        }

        if (!remotePending && hasRequests) {
          writeSettledCredit(activeCacheKey, charged);
          setState({ charged, requests, status: "settled" });
          return;
        }

        if (failed && !remotePending && !hasRequests) {
          setState({ status: "settled" });
          return;
        }

        if (settlementAttempts < MAX_SETTLEMENT_POLLS) {
          settlementAttempts += 1;
          setState((prev) => ({
            charged: displayCharged ?? prev.charged,
            requests: requests ?? prev.requests,
            status: "settling",
          }));
          timer = setTimeout(() => void load(), SETTLEMENT_USAGE_POLL_MS);
          return;
        }

        setState((prev) => ({
          charged: displayCharged ?? prev.charged,
          requests: requests ?? prev.requests,
          status: "delayed",
        }));
      } catch {
        if (!active) return;
        if (errorAttempts < MAX_ERROR_RETRIES) {
          errorAttempts += 1;
          timer = setTimeout(() => void load(), ERROR_RETRY_MS);
          return;
        }
        setState((prev) => ({
          charged: prev.charged,
          requests: prev.requests,
          status: "error",
        }));
      }
    };

    void load();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [
    failed,
    hasEnterpriseCalls,
    hasPartialActivity,
    hubMode,
    identity,
    retry,
    turnActive,
  ]);

  if (hubMode || !scope || !bindings.length || !hasEnterpriseCalls) {
    return null;
  }

  const hasPositiveCharge = Boolean(
    state.charged && creditMicros(state.charged) > 0n,
  );
  if (failed && !hasPositiveCharge) {
    return null;
  }
  const showSettlingPlaceholder =
    state.status === "settling" && !hasPositiveCharge;
  const formattedCharge = state.charged
    ? formatCredits(state.charged, locale)
    : undefined;
  const displayModelName =
    resolvedModelName ||
    lookupModelDisplayName(
      modelDisplayMapCache,
      usageSummary.providerId,
      usageSummary.modelName,
    ) ||
    usageSummary.modelName;
  const numberFmt = new Intl.NumberFormat(locale);
  const springEase: [number, number, number, number] = [0.22, 1, 0.36, 1];

  const statusBadgeText =
    state.status === "settled"
      ? zh
        ? "已结算"
        : "Settled"
      : state.status === "delayed"
        ? zh
          ? "待确认"
          : "Pending"
        : state.status === "error"
          ? zh
            ? "获取失败"
            : "Unavailable"
          : zh
            ? "结算中"
            : "Settling";

  const receiptPortal =
    typeof document !== "undefined"
      ? createPortal(
          <AnimatePresence>
            {receiptOpen && receiptPos ? (
              <motion.div
                ref={cardRef}
                role="dialog"
                aria-label={zh ? "积分计费明细" : "Credit Billing Details"}
                className={styles.receiptCard}
                style={{
                  left: receiptPos.left,
                  top: receiptPos.top,
                  bottom: receiptPos.bottom,
                  transformOrigin: receiptPos.placeAbove
                    ? "bottom left"
                    : "top left",
                }}
                initial={
                  reducedMotion
                    ? { opacity: 1 }
                    : {
                        opacity: 0,
                        y: receiptPos.placeAbove ? 6 : -6,
                        scale: 0.96,
                      }
                }
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={
                  reducedMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        y: receiptPos.placeAbove ? 4 : -4,
                        scale: 0.97,
                      }
                }
                transition={{
                  duration: reducedMotion ? 0 : 0.18,
                  ease: springEase,
                }}
              >
                <div className={styles.receiptHeader}>
                  <span className={styles.receiptTitle}>
                    {zh ? "积分计费明细" : "Credit Details"}
                  </span>
                  <div className={styles.receiptHeaderRight}>
                    <span
                      className={styles.receiptBadge}
                      data-status={state.status}
                    >
                      <span
                        className={styles.receiptBadgeDot}
                        aria-hidden="true"
                      />
                      <span>{statusBadgeText}</span>
                    </span>
                    <button
                      type="button"
                      className={styles.receiptSyncBtn}
                      title={zh ? "刷新明细" : "Refresh"}
                      onClick={() => setRetry((prev) => prev + 1)}
                    >
                      <RefreshCw size={11} />
                    </button>
                  </div>
                </div>

                <div className={styles.receiptBody}>
                  <div className={styles.receiptHero}>
                    <span className={styles.receiptAmount}>
                      {showSettlingPlaceholder
                        ? "—"
                        : (formattedCharge ?? "—")}
                    </span>
                    <span className={styles.receiptUnit}>
                      {zh ? "积分" : "credits"}
                    </span>
                  </div>

                  {displayModelName ||
                  usageSummary.promptTokens ||
                  usageSummary.completionTokens ||
                  usageSummary.totalTokens ||
                  state.requests ? (
                    <>
                      <hr className={styles.receiptDivider} />
                      <div className={styles.receiptRows}>
                        {displayModelName ? (
                          <div className={styles.receiptRow}>
                            <span className={styles.receiptRowLabel}>
                              {zh ? "模型" : "Model"}
                            </span>
                            <span
                              className={styles.receiptRowValue}
                              title={displayModelName}
                            >
                              {displayModelName}
                            </span>
                          </div>
                        ) : null}
                        {usageSummary.promptTokens ||
                        usageSummary.completionTokens ||
                        usageSummary.totalTokens ? (
                          <div className={styles.receiptRow}>
                            <span className={styles.receiptRowLabel}>Token</span>
                            <span className={styles.receiptRowValue}>
                              {usageSummary.promptTokens !== undefined &&
                              usageSummary.completionTokens !== undefined
                                ? zh
                                  ? `${numberFmt.format(usageSummary.promptTokens)} 输入 · ${numberFmt.format(usageSummary.completionTokens)} 输出`
                                  : `${numberFmt.format(usageSummary.promptTokens)} in · ${numberFmt.format(usageSummary.completionTokens)} out`
                                : numberFmt.format(
                                    usageSummary.totalTokens ?? 0,
                                  )}
                            </span>
                          </div>
                        ) : null}
                        {state.requests ? (
                          <div className={styles.receiptRow}>
                            <span className={styles.receiptRowLabel}>
                              {zh ? "请求次数" : "Requests"}
                            </span>
                            <span className={styles.receiptRowValue}>
                              {zh
                                ? `${numberFmt.format(state.requests)} 次`
                                : `${numberFmt.format(state.requests)}`}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </>
                  ) : null}
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>,
          document.body,
        )
      : null;

  return (
    <div
      ref={anchorRef}
      className={styles.footerAnchor}
      data-status={state.status}
    >
      <motion.button
        type="button"
        layout={reducedMotion ? false : "size"}
        initial={reducedMotion ? false : { opacity: 0, y: 3 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{
          duration: reducedMotion ? 0 : 0.2,
          ease: springEase,
          layout: { duration: reducedMotion ? 0 : 0.22, ease: springEase },
        }}
        className={styles.trigger}
        aria-expanded={receiptOpen}
        aria-haspopup="dialog"
        onClick={() => setReceiptOpen((open) => !open)}
      >
        {state.status === "settled" ? (
          <svg
            viewBox="0 0 12 12"
            fill="none"
            aria-hidden="true"
            className={styles.checkIcon}
          >
            <motion.path
              d="M2.4 6.2L4.9 8.7L9.6 3.5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={reducedMotion ? false : { pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{
                duration: reducedMotion ? 0 : 0.26,
                ease: springEase,
              }}
            />
          </svg>
        ) : state.status === "delayed" || state.status === "error" ? (
          <span className={styles.amberDot} aria-hidden="true" />
        ) : (
          <span className={styles.equalizer} aria-hidden="true">
            <span className={styles.equalizerBar} />
            <span className={styles.equalizerBar} />
            <span className={styles.equalizerBar} />
          </span>
        )}

        {showSettlingPlaceholder ? (
          <span className={styles.settlingText}>
            {zh ? "核算中" : "Metering"}
          </span>
        ) : state.status === "error" && !(formattedCharge && hasPositiveCharge) ? (
          <span className={styles.inlineTagWarn}>
            {zh ? "账单暂不可用" : "Bill unavailable"}
          </span>
        ) : (
          <>
            <span className={styles.metricValueSlot}>
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={formattedCharge || "dash"}
                  className={styles.metricValue}
                  initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: -4 }}
                  transition={{
                    duration: reducedMotion ? 0 : 0.16,
                    ease: springEase,
                  }}
                >
                  {formattedCharge ?? "—"}
                </motion.span>
              </AnimatePresence>
            </span>
            <span className={styles.metricUnit}>
              {zh ? "积分" : "cr"}
            </span>
            {state.status === "delayed" ? (
              <span className={styles.inlineTagWarn}>
                {zh ? "· 待确认" : "· pending"}
              </span>
            ) : null}
          </>
        )}

        <ChevronUp className={styles.chevron} aria-hidden="true" />
      </motion.button>

      {state.status === "delayed" || state.status === "error" ? (
        <button
          type="button"
          className={styles.inlineAction}
          onClick={() => setRetry((prev) => prev + 1)}
        >
          <RefreshCw size={10} />
          <span>
            {state.status === "error"
              ? zh
                ? "重试"
                : "Retry"
              : zh
                ? "刷新"
                : "Refresh"}
          </span>
        </button>
      ) : null}

      {receiptPortal}
    </div>
  );
}
