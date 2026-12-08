import type { TurnScope } from "../../api/modules/enterpriseHub";
import { creditMicros } from "./credits";

export const ENTERPRISE_TURNS_STORAGE_KEY = "newdee-enterprise-hub-turns-v1";

const latestSubmissions = new Map<string, string>();
let attributionEnabled = true;

export function setEnterpriseAttributionEnabled(enabled: boolean): void {
  attributionEnabled = enabled;
}

export function isEnterpriseAttributionEnabled(): boolean {
  return attributionEnabled;
}

function createSubmissionId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID().replace(/-/g, "");
  }
  const bytes = new Uint8Array(16);
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.getRandomValues === "function"
  ) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function getLatestEnterpriseSubmission(
  agentId: string | null | undefined,
  sessionId: string | null | undefined,
): string | undefined {
  return latestSubmissions.get(
    JSON.stringify([agentId || "default", sessionId || ""]),
  );
}

export function attachEnterpriseSubmission(
  payload: Record<string, unknown>,
  agentId: string,
): Record<string, unknown> {
  if (!attributionEnabled) {
    return payload;
  }
  const submissionId = createSubmissionId();
  const sessionId = String(payload.session_id || "");
  latestSubmissions.set(
    JSON.stringify([agentId || "default", sessionId]),
    submissionId,
  );
  const existingContext =
    payload.request_context && typeof payload.request_context === "object"
      ? (payload.request_context as Record<string, unknown>)
      : {};
  return {
    ...payload,
    request_context: {
      ...existingContext,
      usage_submission_id: submissionId,
    },
  };
}

export function accountingFromResponse(data: any): TurnScope | null {
  const candidates = [
    data?.usage?.accounting,
    data?.metadata?.qwenpaw_turn_usage?.usage?.accounting,
    data?.metadata?.metadata?.qwenpaw_turn_usage?.usage?.accounting,
  ];
  const messages = [
    ...(Array.isArray(data?.messages) ? data.messages : []),
    ...(Array.isArray(data?.output) ? data.output : []),
  ].reverse();
  for (const msg of messages) {
    candidates.push(
      msg?.metadata?.qwenpaw_turn_usage?.usage?.accounting,
      msg?.metadata?.metadata?.qwenpaw_turn_usage?.usage?.accounting,
    );
  }
  return (
    candidates.find(
      (scope) =>
        scope?.schema_version === 2 &&
        typeof scope.conversation_key === "string" &&
        typeof scope.turn_id === "string",
    ) || null
  );
}

export function sumCharged(
  results: Array<{ credits?: { charged?: unknown } }>,
): string {
  let micros = 0n;
  for (const result of results) {
    const value = result?.credits?.charged;
    if (
      typeof value !== "string" ||
      !/^\d{1,19}(?:\.\d{1,6})?$/.test(value)
    ) {
      throw new Error("invalid_credit_amount");
    }
    micros += creditMicros(value);
  }
  return `${micros / 1_000_000n}.${(micros % 1_000_000n)
    .toString()
    .padStart(6, "0")}`;
}
