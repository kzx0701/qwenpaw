import type { AgentSummary } from "../api/types/agents";

/**
 * App-managed profiles are execution engines for their owning PawApp, not
 * standalone personalities in the host's general-purpose Chat surface.
 * Treat an absent field as visible for compatibility with older hosts.
 */
export function isAgentAvailableInChat(agent: AgentSummary): boolean {
  return agent.available_in_chat !== false;
}

/**
 * Pick the best enabled chat-capable agent id when the current selection is
 * missing, hidden from Chat, or disabled.
 */
export function resolveFallbackAgentId(
  agents: AgentSummary[],
  activeAgent?: string | null,
  excludeIds?: Iterable<string>,
): string | null {
  const excluded = new Set(excludeIds ?? []);
  const selectable = agents.filter(
    (agent) =>
      !excluded.has(agent.id) &&
      isAgentAvailableInChat(agent) &&
      agent.enabled !== false,
  );
  if (selectable.length === 0) return null;
  if (activeAgent) {
    const active = selectable.find((agent) => agent.id === activeAgent);
    if (active) return active.id;
  }
  const defaultAgent = selectable.find((agent) => agent.id === "default");
  if (defaultAgent) return defaultAgent.id;
  return selectable[0].id;
}
