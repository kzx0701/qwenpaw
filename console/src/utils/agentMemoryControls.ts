import type {
  AgentMemoryControls,
  AgentProfileConfig,
} from "@/api/types/agents";
import type { AgentsRunningConfig } from "@/api/types/agent";

export const DEFAULT_AGENT_MEMORY_CONTROLS: AgentMemoryControls = {
  memory_enabled: true,
  auto_memory_enabled: true,
  memory_search_enabled: true,
  auto_memory_search_enabled: false,
  dream_cron_enabled: true,
  scroll_history_enabled: true,
};

export const DEFAULT_LIGHTWEIGHT_MEMORY_CONTROLS: AgentMemoryControls = {
  memory_enabled: false,
  auto_memory_enabled: false,
  memory_search_enabled: false,
  auto_memory_search_enabled: false,
  dream_cron_enabled: false,
  scroll_history_enabled: false,
};

export function normalizeMemoryControls(
  value?: Partial<AgentMemoryControls> | null,
  fallback: AgentMemoryControls = DEFAULT_AGENT_MEMORY_CONTROLS,
): AgentMemoryControls {
  return {
    memory_enabled: value?.memory_enabled ?? fallback.memory_enabled,
    auto_memory_enabled:
      value?.auto_memory_enabled ?? fallback.auto_memory_enabled,
    memory_search_enabled:
      value?.memory_search_enabled ?? fallback.memory_search_enabled,
    auto_memory_search_enabled:
      value?.auto_memory_search_enabled ?? fallback.auto_memory_search_enabled,
    dream_cron_enabled:
      value?.dream_cron_enabled ?? fallback.dream_cron_enabled,
    scroll_history_enabled:
      value?.scroll_history_enabled ?? fallback.scroll_history_enabled,
  };
}

export function memoryControlsFromAgentConfig(
  config: AgentProfileConfig,
): AgentMemoryControls {
  const running = (config.running ?? {}) as Partial<AgentsRunningConfig>;
  const reme = running.reme_light_memory_config;
  const rawInterval = reme?.auto_memory_interval as number | null | undefined;
  const memoryEnabled =
    (running.memory_manager_backend ?? "remelight").trim().toLowerCase() !==
    "none";
  return {
    memory_enabled: memoryEnabled,
    auto_memory_enabled: memoryEnabled
      ? rawInterval === null || rawInterval === undefined
        ? true
        : rawInterval > 0
      : false,
    memory_search_enabled: memoryEnabled
      ? reme?.memory_search_enabled ?? true
      : false,
    auto_memory_search_enabled: memoryEnabled
      ? reme?.auto_memory_search_config?.enabled ?? false
      : false,
    dream_cron_enabled: memoryEnabled
      ? reme?.dream_cron_enabled ?? true
      : false,
    scroll_history_enabled: running.light_context_config?.strategy !== "native",
  };
}
