import { useContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Coins, RefreshCw } from "lucide-react";

import {
  enterpriseHubApi,
  type TurnScope,
} from "../../api/modules/enterpriseHub";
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

export function EnterpriseTurnCredits({
  data,
  isLast,
}: {
  data: any;
  isLast?: boolean;
}) {
  const hubMode = useContext(HubModeContext);
  const { i18n } = useTranslation();
  const locale = i18n.language || "zh";
  const zh = locale.startsWith("zh");

  const submissionsRef = useRef<Map<string, string>>(new Map());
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

  if (
    !hubMode &&
    isLast &&
    !ended &&
    data?.id &&
    latestSubmission &&
    !submissionsRef.current.has(data.id)
  ) {
    submissionsRef.current.set(data.id, latestSubmission);
  }
  const submission = data?.id
    ? submissionsRef.current.get(data.id)
    : undefined;

  const [resolved, setResolved] = useState<TurnScope | null>(() =>
    data?.id ? readTurnHistory()[data.id] || null : null,
  );

  useEffect(() => {
    if (hubMode || !submission) return undefined;
    let active = true;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const value = await enterpriseHubApi.getTurnScope(submission);
        if (!active) return;
        setResolved(value);
        if (data?.id && value.hub_bindings?.length) {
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
        if (
          !value.running_calls &&
          !value.running_turns &&
          value.calls?.length
        ) {
          return;
        }
      } catch {
        /* A new turn may not be admitted yet. */
      }
      if (active && ++attempts < 60) {
        timer = setTimeout(poll, 2000);
      }
    };

    void poll();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [data?.id, hubMode, submission]);

  const scope = hubMode ? null : accountingFromResponse(data) || resolved;
  const bindings = scope?.hub_bindings || [];
  const identity = JSON.stringify([
    scope?.conversation_key,
    scope?.turn_id,
    bindings,
  ]);
  const [state, setState] = useState<{
    charged?: string;
    pending?: boolean;
    error?: boolean;
  } | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    setState(null);
    if (hubMode || !scope || !bindings.length) return undefined;

    const load = async () => {
      try {
        const results = await Promise.all(
          bindings.map((binding) =>
            enterpriseHubApi.getConversationUsage({
              conversation_key: scope.conversation_key,
              turn_id: scope.turn_id,
              hub_id: binding.hub_id,
              user_id: binding.user_id,
            }),
          ),
        );
        const charged = sumCharged(results);
        if (!active) return;
        const pending =
          results.some((r) => (r.pending_requests ?? 0) > 0) ||
          Boolean(scope.running_calls) ||
          Boolean(scope.running_turns) ||
          results.some((r) => !r.requests);
        setState({ charged, pending });
        if (pending && ++attempts < 12) {
          timer = setTimeout(load, 2000);
        }
      } catch {
        if (!active) return;
        setState({ error: true });
        if (++attempts < 3) {
          timer = setTimeout(load, 3000);
        }
      }
    };

    void load();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [hubMode, identity, scope?.running_calls, scope?.running_turns, retry]);

  if (hubMode || !scope || !bindings.length) {
    return null;
  }

  const settling = !state || state.pending;

  return (
    <div className={styles.turnPill}>
      <Coins size={13} className={styles.coinsIcon} />
      {state?.error ? (
        <>
          <span>{zh ? "本轮积分暂不可用" : "Turn credits unavailable"}</span>
          <button
            type="button"
            className={styles.retryBtn}
            onClick={() => setRetry((prev) => prev + 1)}
          >
            <RefreshCw size={11} />
            <span>{zh ? "重试" : "Retry"}</span>
          </button>
        </>
      ) : (
        <span className={styles.summaryRow}>
          <span>
            {zh ? "企业积分" : "Hub credits"}{" "}
            {state?.charged ? formatCredits(state.charged, locale) : "—"}
          </span>
          <span className={styles.stateTag}>
            {settling ? (
              <>
                <span className={styles.settlingDot} />
                <span>{zh ? "结算中" : "Settling"}</span>
              </>
            ) : (
              <>
                <Check size={11} className={styles.settledIcon} />
                <span>{zh ? "已结算" : "Settled"}</span>
              </>
            )}
          </span>
        </span>
      )}
    </div>
  );
}

void creditMicros;
