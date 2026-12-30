import { buildAuthHeaders } from "../authHeaders";
import { getApiUrl } from "../config";
import { request } from "../request";
import {
  DownloadCancelledError,
  downloadFileFromUrl,
} from "../../utils/downloadFileFromUrl";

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

export interface PersonalLicenseInfo {
  valid: boolean;
  expired?: boolean;
  company: string;
  username: string;
  phone: string;
  expiresAt: number | null;
}

export interface PersonalRequestPayload {
  company: string;
  username: string;
  phone: string;
}

export interface PersonalRequestResult {
  requestCode: string;
  filename: string;
  fileContent: string;
  deviceIdPreview: string;
  createdAt: number;
}

export interface HubStatus extends HubSavedPreferences {
  connected: boolean;
  personalMode?: boolean;
  personalLicense?: PersonalLicenseInfo | null;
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

let cachedHubStatus: HubStatus | null = null;

export function getCachedEnterpriseHubStatus(): HubStatus | null {
  return cachedHubStatus;
}

export function setCachedEnterpriseHubStatus(status: HubStatus | null): void {
  cachedHubStatus = status;
}

export function emitEnterpriseHubStatusChanged(status?: HubStatus): void {
  if (status) {
    cachedHubStatus = status;
  }
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent<HubStatus | undefined>(ENTERPRISE_HUB_STATUS_EVENT, {
      detail: status,
    }),
  );
}

export const enterpriseHubApi = {
  getStatus: async () => {
    const res = await request<HubStatus>("/newdee-enterprise-hub/status");
    cachedHubStatus = res;
    return res;
  },

  refreshCatalog: () =>
    request<{ ok: boolean; count: number; changed: boolean }>(
      "/newdee-enterprise-hub/refresh-catalog",
      { method: "POST" },
    ),

  connect: (body: HubConnectPayload) =>
    request<HubConnectResult>("/newdee-enterprise-hub/connect", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  disconnect: () =>
    request<HubDisconnectResult>("/newdee-enterprise-hub/disconnect", {
      method: "POST",
    }),

  createPersonalRequest: (body: PersonalRequestPayload) =>
    request<PersonalRequestResult>("/newdee-enterprise-hub/personal-request", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  downloadPersonalRequestFile: async (
    body: PersonalRequestPayload,
    filename: string,
  ): Promise<boolean> => {
    const query = new URLSearchParams({
      company: body.company,
      username: body.username,
      phone: body.phone,
    });
    const url = getApiUrl(
      `/newdee-enterprise-hub/personal-request-file?${query}`,
    );
    try {
      await downloadFileFromUrl(url, filename, {
        headers: buildAuthHeaders(),
        errorMessage: "Failed to download activation request",
      });
      return true;
    } catch (error) {
      if (error instanceof DownloadCancelledError) {
        return false;
      }
      throw error;
    }
  },

  activatePersonal: (inviteCode: string) =>
    request<HubStatus>("/newdee-enterprise-hub/personal-activate", {
      method: "POST",
      body: JSON.stringify({ invite_code: inviteCode }),
    }),

  connectPersonal: (inviteCode?: string) =>
    request<HubStatus>("/newdee-enterprise-hub/personal-connect", {
      method: "POST",
      body: JSON.stringify({ invite_code: inviteCode ?? "" }),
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
