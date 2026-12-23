import { useEffect, useState } from "react";
import { Button, Empty, Modal, Space, Spin, Typography } from "antd";
import { Check as CheckOutlined } from "lucide-react";
import { useTranslation } from "react-i18next";
import { agentsApi } from "@/api/modules/agents";
import { skillApi } from "@/api/modules/skill";
import type {
  AgentMemoryControls,
  LightweightToolOption,
} from "@/api/types/agents";
import type { PoolSkillSpec } from "@/api/types/skill";
import { useAppMessage } from "@/hooks/useAppMessage";
import {
  DEFAULT_LIGHTWEIGHT_MEMORY_CONTROLS,
  normalizeMemoryControls,
} from "@/utils/agentMemoryControls";
import { AgentMemoryControlsPanel } from "./AgentMemoryControls";
import styles from "../index.module.less";

const { Text } = Typography;

interface LightweightAgentConfigModalProps {
  open: boolean;
  onCancel: () => void;
  onSaved?: () => void;
}

export function LightweightAgentConfigModal({
  open,
  onCancel,
  onSaved,
}: LightweightAgentConfigModalProps) {
  const { t } = useTranslation();
  const { message } = useAppMessage();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [memory, setMemory] = useState<AgentMemoryControls>(
    DEFAULT_LIGHTWEIGHT_MEMORY_CONTROLS,
  );
  const [toolNames, setToolNames] = useState<string[]>([]);
  const [skillNames, setSkillNames] = useState<string[]>([]);
  const [availableTools, setAvailableTools] = useState<LightweightToolOption[]>(
    [],
  );
  const [poolSkills, setPoolSkills] = useState<PoolSkillSpec[]>([]);

  useEffect(() => {
    if (!open) {
      return;
    }
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const response = await agentsApi.getLightweightConfig();
        if (!active) return;
        setMemory(
          normalizeMemoryControls(
            response.config.memory,
            DEFAULT_LIGHTWEIGHT_MEMORY_CONTROLS,
          ),
        );
        setToolNames(response.config.tool_names ?? []);
        setSkillNames(response.config.skill_names ?? []);
        setAvailableTools(response.available_tools ?? []);
        const skills = await skillApi.listSkillPoolSkills().catch(() => []);
        if (active) setPoolSkills(skills);
      } catch (error) {
        if (!active) return;
        console.error("Failed to load lightweight agent config:", error);
        message.error(t("agent.lightweight.loadFailed"));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [open, message, t]);

  const toggleTool = (name: string) => {
    setToolNames((prev) =>
      prev.includes(name)
        ? prev.filter((item) => item !== name)
        : [...prev, name],
    );
  };

  const toggleSkill = (name: string) => {
    setSkillNames((prev) =>
      prev.includes(name)
        ? prev.filter((item) => item !== name)
        : [...prev, name],
    );
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await agentsApi.updateLightweightConfig({
        memory,
        tool_names: toolNames,
        skill_names: skillNames,
      });
      message.success(t("agent.lightweight.saveSuccess"));
      onSaved?.();
      onCancel();
    } catch (error) {
      console.error("Failed to save lightweight agent config:", error);
      message.error(t("agent.lightweight.saveFailed"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={t("agent.lightweight.title")}
      onOk={() => void handleSave()}
      onCancel={onCancel}
      confirmLoading={saving}
      okButtonProps={{ disabled: loading }}
      okText={t("common.save")}
      cancelText={t("common.cancel")}
      width={820}
      styles={{ body: { maxHeight: "72vh", overflowY: "auto" } }}
      destroyOnHidden
    >
      <Spin spinning={loading}>
        <div style={{ marginBottom: 12 }}>
          <Text type="secondary">{t("agent.lightweight.description")}</Text>
        </div>

        <AgentMemoryControlsPanel value={memory} onChange={setMemory} />

        <div className={styles.lightweightSection}>
          <div className={styles.lightweightSectionHeader}>
            <div>
              <strong>{t("agent.lightweight.toolsTitle")}</strong>
              <span style={{ display: "block" }}>
                {t("agent.lightweight.toolsDescription")}
              </span>
            </div>
            <Space size={4}>
              <Button
                size="small"
                type="primary"
                onClick={() =>
                  setToolNames(availableTools.map((tool) => tool.name))
                }
              >
                {t("agent.selectAll")}
              </Button>
              <Button
                size="small"
                type="default"
                onClick={() => setToolNames([])}
              >
                {t("agent.selectNone")}
              </Button>
            </Space>
          </div>
          {availableTools.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("agent.lightweight.noTools")}
            />
          ) : (
            <div className={styles.pickerGrid}>
              {availableTools.map((tool) => {
                const selected = toolNames.includes(tool.name);
                const label = t(`tools.catalog.${tool.name}.name`, tool.name);
                const description = t(
                  `tools.catalog.${tool.name}.description`,
                  tool.description || "",
                );
                return (
                  <div
                    key={tool.name}
                    className={`${styles.pickerCard} ${
                      selected ? styles.pickerCardSelected : ""
                    }`}
                    title={description}
                    onClick={() => toggleTool(tool.name)}
                  >
                    {selected && (
                      <span className={styles.pickerCheck}>
                        <CheckOutlined size="1em" />
                      </span>
                    )}
                    <div className={styles.pickerCardTitle}>{label}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className={styles.lightweightSection}>
          <div className={styles.lightweightSectionHeader}>
            <div>
              <strong>{t("agent.lightweight.skillsTitle")}</strong>
              <span style={{ display: "block" }}>
                {t("agent.lightweight.skillsDescription")}
              </span>
            </div>
            <Space size={4}>
              <Button
                size="small"
                type="default"
                onClick={() => setSkillNames([])}
              >
                {t("agent.selectNone")}
              </Button>
            </Space>
          </div>
          {poolSkills.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t("agent.noPoolSkills")}
            />
          ) : (
            <div className={styles.pickerGrid}>
              {poolSkills.map((skill) => {
                const selected = skillNames.includes(skill.name);
                return (
                  <div
                    key={skill.name}
                    className={`${styles.pickerCard} ${
                      selected ? styles.pickerCardSelected : ""
                    }`}
                    title={skill.description || skill.name}
                    onClick={() => toggleSkill(skill.name)}
                  >
                    {selected && (
                      <span className={styles.pickerCheck}>
                        <CheckOutlined size="1em" />
                      </span>
                    )}
                    <div className={styles.pickerCardTitle}>{skill.name}</div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Spin>
    </Modal>
  );
}
