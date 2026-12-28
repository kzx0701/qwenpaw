import type { AgentSummary } from "@/api/types/agents";

// [NEWDEE] Both "default" and "lightweight" stay fixed at the top and cannot be reordered or displaced.
const FIXED_TOP_AGENT_IDS = new Set(["default", "lightweight"]);

export function reorderAgents(
  agents: AgentSummary[],
  activeId: string,
  overId: string,
): AgentSummary[] {
  if (activeId === overId) {
    return agents;
  }

  const oldIndex = agents.findIndex((agent) => agent.id === activeId);
  const newIndex = agents.findIndex((agent) => agent.id === overId);

  if (oldIndex === -1 || newIndex === -1) {
    return agents;
  }

  const activeAgent = agents[oldIndex];
  const overAgent = agents[newIndex];
  const activeFixed = FIXED_TOP_AGENT_IDS.has(activeAgent.id);
  const overFixed = FIXED_TOP_AGENT_IDS.has(overAgent.id);
  const activePinned = activeFixed || activeAgent.pinned;
  const overPinned = overFixed || overAgent.pinned;
  if (
    activeFixed ||
    overFixed ||
    Boolean(activePinned) !== Boolean(overPinned)
  ) {
    return agents;
  }

  const nextAgents = [...agents];
  const [movedAgent] = nextAgents.splice(oldIndex, 1);
  nextAgents.splice(newIndex, 0, movedAgent);
  return nextAgents;
}
