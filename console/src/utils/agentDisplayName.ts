import type { TFunction } from "i18next";
import type { AgentSummary } from "../api/types/agents";

export const DEFAULT_AGENT_ID = "default";
export const DEFAULT_AGENT_DISPLAY_NAME = "Default Agent";
// [NEWDEE] Treat built-in lightweight agent default names (including legacy "轻量智能体" / "Lightweight Agent") as i18n placeholders so it defaults to "快捷智能体".
export const LIGHTWEIGHT_AGENT_ID = "lightweight";
export const LIGHTWEIGHT_AGENT_DISPLAY_NAME = "Quick Agent";

const DEFAULT_AGENT_PLACEHOLDER_NAMES = new Set([
  DEFAULT_AGENT_DISPLAY_NAME,
  "Default",
]);

const LIGHTWEIGHT_AGENT_PLACEHOLDER_NAMES = new Set([
  LIGHTWEIGHT_AGENT_DISPLAY_NAME,
  "Lightweight Agent",
  "Lightweight",
  "轻量智能体",
  "快捷智能体",
]);

export function isDefaultAgentPlaceholderName(name?: string | null): boolean {
  return !name || DEFAULT_AGENT_PLACEHOLDER_NAMES.has(name.trim());
}

export function isLightweightAgentPlaceholderName(
  name?: string | null,
): boolean {
  return !name || LIGHTWEIGHT_AGENT_PLACEHOLDER_NAMES.has(name.trim());
}

/** UI label for an agent; `default` and `lightweight` ids use i18n unless customized, others use API `name` (fallback: id). */
export function getAgentDisplayName(
  agent: Pick<AgentSummary, "id" | "name">,
  t: TFunction,
): string {
  // For default agent, preserve i18n unless explicitly customized
  if (agent.id === DEFAULT_AGENT_ID) {
    // If name is customized (not a default placeholder), show custom name
    if (!isDefaultAgentPlaceholderName(agent.name)) {
      return agent.name!;
    }
    // Otherwise, fall back to localized default name
    return t("agent.defaultDisplayName");
  }
  // [NEWDEE] For built-in lightweight agent, preserve i18n ("快捷智能体" / "Quick Agent") unless explicitly customized
  if (agent.id === LIGHTWEIGHT_AGENT_ID) {
    if (!isLightweightAgentPlaceholderName(agent.name)) {
      return agent.name!;
    }
    return t("agent.lightweight.displayName");
  }
  // For other agents, use user-defined name or fallback to id
  return agent.name || agent.id;
}
