import { request } from "../request";

export interface HubUsageEntry {
  credits?: unknown;
  charged?: number;
  reserved?: number;
  remaining?: number | null;
  requests?: number;
  token_limit?: number | null;
}

export interface HubUsage {
  reset_at?: string;
  member: HubUsageEntry;
  organization_blocked: boolean;
  timezone: string;
}

export interface HubSavedProfile {
  baseUrl: string;
  username: string;
  password: string;
}

export interface HubSavedPreferences {
  rememberAccount?: boolean;
  rememberPassword?: boolean;
  savedProfiles?: HubSavedProfile[];
}

export interface HubStatus extends HubSavedPreferences {
  connected: boolean;
  personalMode?: boolean;
  baseUrl: string | null;
  username: string | null;
  lastBaseUrl?: string | null;
  lastUsername?: string | null;
  usage: HubUsage | null;
}

export function isDesktopAccessAuthorized(
  status: Pick<HubStatus, "connected" | "personalMode"> | null | undefined,
): boolean {
  return Boolean(status?.connected || status?.personalMode);
}

export interface HubConnectPayload {
  base_url: string;
  username: string;
  password: string;
  remember_account: boolean;
  remember_password: boolean;
}

export interface HubConnectResult extends HubSavedPreferences {
  baseUrl: string;
  username: string;
  usage: HubUsage | null;
}

export interface HubDisconnectResult extends HubSavedPreferences {
  ok: boolean;
}

export interface HubBinding {
  hub_id: string;
  user_id: string;
}

export interface TurnScope {
  schema_version: number;
  conversation_key: string;
  turn_id: string;
  hub_bindings?: HubBinding[];
  running_calls?: number;
  running_turns?: number;
  calls?: Array<{ provider_id: string }>;
}

export interface ConversationUsageResult {
  pending_requests?: number;
  requests?: number;
  credits?: {
    charged?: unknown;
  };
}

export const ENTERPRISE_HUB_STATUS_EVENT = "qwenpaw:enterprise-hub-updated";

export function emitEnterpriseHubStatusChanged(status?: HubStatus): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<HubStatus | undefined>(ENTERPRISE_HUB_STATUS_EVENT, {
      detail: status,
    }),
  );
}

export const enterpriseHubApi = {
  getStatus: () => request<HubStatus>("/newdee-enterprise-hub/status"),

  connect: (body: HubConnectPayload) =>
    request<HubConnectResult>("/newdee-enterprise-hub/connect", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  disconnect: () =>
    request<HubDisconnectResult>("/newdee-enterprise-hub/disconnect", {
      method: "POST",
    }),

  connectPersonal: (inviteCode: string) =>
    request<HubStatus>("/newdee-enterprise-hub/personal-connect", {
      method: "POST",
      body: JSON.stringify({ invite_code: inviteCode }),
    }),

  disconnectPersonal: () =>
    request<HubStatus & { ok: boolean }>(
      "/newdee-enterprise-hub/personal-disconnect",
      {
        method: "POST",
      },
    ),

  getTurnScope: (submissionId: string) =>
    request<TurnScope>(
      `/newdee-enterprise-hub/turn-scope?submission_id=${encodeURIComponent(
        submissionId,
      )}`,
    ),

  getConversationUsage: (params: {
    conversation_key: string;
    turn_id: string;
    hub_id: string;
    user_id: string;
  }) => {
    const query = new URLSearchParams(params);
    return request<ConversationUsageResult>(
      `/newdee-enterprise-hub/conversation-usage?${query}`,
    );
  },
};
