import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Check,
  ChevronRight,
  Clock,
  Copy,
  FileWarning,
  Info,
  KeyRound,
  ShieldAlert,
  WifiOff,
} from "lucide-react";
import styles from "./FriendlyResponseError.module.less";

export type FriendlyErrorKind =
  | "network_timeout"
  | "rate_limited"
  | "service_busy"
  | "payload_too_large"
  | "context_overflow"
  | "content_safety"
  | "quota_exceeded"
  | "auth_error"
  | "unknown";

const KNOWN_KINDS = new Set<FriendlyErrorKind>([
  "network_timeout",
  "rate_limited",
  "service_busy",
  "payload_too_large",
  "context_overflow",
  "content_safety",
  "quota_exceeded",
  "auth_error",
  "unknown",
]);

export interface ResponseErrorPayload {
  code?: string;
  message?: string;
  kind?: string;
  retryable?: boolean;
  dump_path?: string;
  content?: Array<{ text?: string }>;
}

interface ParsedErrorInfo {
  kind: FriendlyErrorKind;
  code: string;
  cleanMessage: string;
  dumpPath?: string;
}

const DUMP_TAG_RE = /\s*\[dump:\s*([^\]]+)\]\s*$/i;

function extractRawMessage(data: ResponseErrorPayload): string {
  if (typeof data.message === "string" && data.message.trim()) {
    return data.message.trim();
  }
  if (Array.isArray(data.content)) {
    const joined = data.content
      .map((item) => (typeof item?.text === "string" ? item.text : ""))
      .filter(Boolean)
      .join("\n")
      .trim();
    if (joined) return joined;
  }
  return "";
}

export function classifyDisplayError(
  data: ResponseErrorPayload | string | null | undefined,
): ParsedErrorInfo {
  const payload: ResponseErrorPayload =
    typeof data === "string" ? { message: data } : data || {};

  const code = typeof payload.code === "string" ? payload.code.trim() : "";
  const rawMessage = extractRawMessage(payload);
  let dumpPath =
    typeof payload.dump_path === "string" && payload.dump_path.trim()
      ? payload.dump_path.trim()
      : undefined;

  let cleanMessage = rawMessage;
  const dumpMatch = DUMP_TAG_RE.exec(rawMessage);
  if (dumpMatch) {
    if (!dumpPath) {
      dumpPath = dumpMatch[1].trim();
    }
    cleanMessage = rawMessage.replace(DUMP_TAG_RE, "").trim();
  }

  if (
    typeof payload.kind === "string" &&
    KNOWN_KINDS.has(payload.kind as FriendlyErrorKind)
  ) {
    return {
      kind: payload.kind as FriendlyErrorKind,
      code,
      cleanMessage,
      dumpPath,
    };
  }

  const haystack = `${code} ${cleanMessage}`.toLowerCase();

  if (
    /\b429\b/.test(haystack) ||
    haystack.includes("rate_limit") ||
    haystack.includes("rate limit") ||
    haystack.includes("too many requests") ||
    haystack.includes("throttl")
  ) {
    return { kind: "rate_limited", code, cleanMessage, dumpPath };
  }

  if (
    haystack.includes("quota") ||
    haystack.includes("insufficient_quota") ||
    haystack.includes("insufficient balance") ||
    haystack.includes("credit") ||
    haystack.includes("billing") ||
    haystack.includes("arrearage")
  ) {
    return { kind: "quota_exceeded", code, cleanMessage, dumpPath };
  }

  if (
    /\b(401|403)\b/.test(haystack) ||
    haystack.includes("unauthorized") ||
    haystack.includes("authentication") ||
    haystack.includes("invalid_api_key") ||
    haystack.includes("api key") ||
    haystack.includes("configuration_required") ||
    haystack.includes("model_not_found") ||
    haystack.includes("model not found") ||
    haystack.includes("not configured")
  ) {
    return { kind: "auth_error", code, cleanMessage, dumpPath };
  }

  if (
    /\b413\b/.test(haystack) ||
    haystack.includes("request entity too large") ||
    haystack.includes("request body too large") ||
    haystack.includes("request body is too large") ||
    haystack.includes("payload too large") ||
    haystack.includes("failed to buffer the request body: length limit exceeded")
  ) {
    return { kind: "payload_too_large", code, cleanMessage, dumpPath };
  }

  if (
    haystack.includes("context_length") ||
    haystack.includes("context length") ||
    haystack.includes("maximum context") ||
    haystack.includes("too many tokens")
  ) {
    return { kind: "context_overflow", code, cleanMessage, dumpPath };
  }

  if (
    haystack.includes("content_policy") ||
    haystack.includes("content policy") ||
    haystack.includes("content safety") ||
    haystack.includes("safety_filter") ||
    haystack.includes("moderation") ||
    haystack.includes("inappropriate content") ||
    haystack.includes("data_inspection_failed") ||
    haystack.includes("datainspectionfailed")
  ) {
    return { kind: "content_safety", code, cleanMessage, dumpPath };
  }

  if (
    haystack.includes("timeout") ||
    haystack.includes("timed out") ||
    haystack.includes("econnreset") ||
    haystack.includes("econnrefused") ||
    haystack.includes("network") ||
    haystack.includes("connection error") ||
    haystack.includes("connection closed") ||
    haystack.includes("remoteprotocolerror") ||
    haystack.includes("failed to fetch") ||
    haystack.includes("stream_idle_timeout") ||
    haystack.includes("produced no content for")
  ) {
    return { kind: "network_timeout", code, cleanMessage, dumpPath };
  }

  if (
    /\b(500|502|503|504|529)\b/.test(haystack) ||
    haystack.includes("overloaded") ||
    haystack.includes("service unavailable") ||
    haystack.includes("internal server error") ||
    haystack.includes("bad gateway") ||
    haystack.includes("backend_unavailable") ||
    haystack.includes("plugin_busy")
  ) {
    return { kind: "service_busy", code, cleanMessage, dumpPath };
  }

  return { kind: "unknown", code, cleanMessage, dumpPath };
}

function renderKindIcon(kind: FriendlyErrorKind) {
  switch (kind) {
    case "network_timeout":
      return <WifiOff size={14} aria-hidden="true" />;
    case "rate_limited":
    case "service_busy":
      return <Clock size={14} aria-hidden="true" />;
    case "payload_too_large":
    case "context_overflow":
      return <FileWarning size={14} aria-hidden="true" />;
    case "content_safety":
      return <ShieldAlert size={14} aria-hidden="true" />;
    case "auth_error":
    case "quota_exceeded":
      return <KeyRound size={14} aria-hidden="true" />;
    default:
      return <Info size={14} aria-hidden="true" />;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy.
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const FriendlyResponseError = React.memo(function FriendlyResponseError({
  data,
}: {
  data: ResponseErrorPayload | string | null | undefined;
  hasPartialOutput?: boolean;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const info = useMemo(() => classifyDisplayError(data), [data]);

  const summary = t(`chat.friendlyError.${info.kind}.summary`);
  const bodyText = info.cleanMessage || info.dumpPath || "";
  const hasTechnicalDetails = Boolean(info.code || bodyText);

  const diagnosticText = useMemo(() => {
    const lines = [
      `Time: ${new Date().toISOString()}`,
      `Category: ${info.kind}`,
    ];
    if (info.code) lines.push(`Code: ${info.code}`);
    if (info.cleanMessage) lines.push(`Message: ${info.cleanMessage}`);
    if (info.dumpPath) lines.push(`Dump: ${info.dumpPath}`);
    return lines.join("\n");
  }, [info]);

  const handleCopyDiagnostic = async () => {
    const ok = await copyText(diagnosticText);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className={styles.friendlyErrorWrap}
      data-error-kind={info.kind}
    >
      <div className={styles.noticeRow}>
        <span className={styles.icon}>{renderKindIcon(info.kind)}</span>
        <span className={styles.summaryText}>{summary}</span>
        {hasTechnicalDetails ? (
          <button
            type="button"
            className={styles.detailTrigger}
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
          >
            <span>{t("chat.friendlyError.showDetails")}</span>
            <ChevronRight
              size={11}
              aria-hidden="true"
              className={expanded ? styles.chevronOpen : styles.chevron}
            />
          </button>
        ) : null}
      </div>

      {expanded && hasTechnicalDetails ? (
        <div className={styles.secondaryPanel}>
          <div className={styles.panelHeader}>
            <span className={styles.errorCodeTag}>
              {info.code || info.kind}
            </span>
            <button
              type="button"
              className={styles.copyAction}
              onClick={() => void handleCopyDiagnostic()}
              title={t("chat.friendlyError.copyDiagnostic")}
            >
              {copied ? (
                <>
                  <Check size={12} aria-hidden="true" />
                  <span>{t("chat.friendlyError.copiedDiagnostic")}</span>
                </>
              ) : (
                <>
                  <Copy size={12} aria-hidden="true" />
                  <span>{t("chat.friendlyError.copyDiagnostic")}</span>
                </>
              )}
            </button>
          </div>
          {bodyText ? (
            <div className={styles.panelBody}>
              <pre className={styles.detailsBox}>{bodyText}</pre>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

export default FriendlyResponseError;
