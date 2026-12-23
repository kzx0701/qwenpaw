import { Switch } from "antd";
import { useTranslation } from "react-i18next";
import type { AgentMemoryControls } from "@/api/types/agents";
import {
  DEFAULT_AGENT_MEMORY_CONTROLS,
  normalizeMemoryControls,
} from "@/utils/agentMemoryControls";
import styles from "../index.module.less";

interface AgentMemoryControlsPanelProps {
  value?: Partial<AgentMemoryControls> | null;
  onChange?: (next: AgentMemoryControls) => void;
  disabled?: boolean;
}

export function AgentMemoryControlsPanel({
  value,
  onChange,
  disabled = false,
}: AgentMemoryControlsPanelProps) {
  const { t } = useTranslation();
  const controls = normalizeMemoryControls(
    value,
    DEFAULT_AGENT_MEMORY_CONTROLS,
  );
  const update = (patch: Partial<AgentMemoryControls>) => {
    onChange?.({ ...controls, ...patch });
  };

  const toggleRow = (
    key: keyof AgentMemoryControls,
    labelKey: string,
    descriptionKey: string,
    rowDisabled = false,
  ) => (
    <div className={styles.memoryToggleRow} key={key}>
      <div>
        <strong>{t(labelKey)}</strong>
        <span>{t(descriptionKey)}</span>
      </div>
      <Switch
        aria-label={t(labelKey)}
        checked={controls[key]}
        disabled={disabled || rowDisabled}
        onChange={(checked) => update({ [key]: checked })}
      />
    </div>
  );

  return (
    <section
      className={styles.memoryControlsPanel}
      aria-label={t("agent.memoryControls.title")}
    >
      <div className={styles.memoryControlsHeader}>
        <strong>{t("agent.memoryControls.title")}</strong>
        <span>{t("agent.memoryControls.description")}</span>
      </div>
      {toggleRow(
        "memory_enabled",
        "agent.memoryControls.memoryEnabled",
        "agent.memoryControls.memoryEnabledDescription",
      )}
      {toggleRow(
        "scroll_history_enabled",
        "agent.memoryControls.scrollHistoryEnabled",
        "agent.memoryControls.scrollHistoryEnabledDescription",
      )}
      {toggleRow(
        "auto_memory_enabled",
        "agent.memoryControls.autoMemoryEnabled",
        "agent.memoryControls.autoMemoryEnabledDescription",
        !controls.memory_enabled,
      )}
      {toggleRow(
        "memory_search_enabled",
        "agent.memoryControls.memorySearchEnabled",
        "agent.memoryControls.memorySearchEnabledDescription",
        !controls.memory_enabled,
      )}
      {toggleRow(
        "auto_memory_search_enabled",
        "agent.memoryControls.autoMemorySearchEnabled",
        "agent.memoryControls.autoMemorySearchEnabledDescription",
        !controls.memory_enabled,
      )}
      {toggleRow(
        "dream_cron_enabled",
        "agent.memoryControls.dreamCronEnabled",
        "agent.memoryControls.dreamCronEnabledDescription",
        !controls.memory_enabled,
      )}
    </section>
  );
}
