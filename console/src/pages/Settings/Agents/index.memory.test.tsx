import { Form, Radio } from "antd";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/common_setup";
import AgentsPage from "./index";

const mocks = vi.hoisted(() => ({
  agent: {
    id: "existing-agent",
    name: "Existing Agent",
    description: "Existing description",
    workspace_dir: "/workspace/existing-agent",
    enabled: true,
    backend: "qwenpaw",
  },
  getAgent: vi.fn(),
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
  updateMemorySettings: vi.fn(),
  listSkillPoolSkills: vi.fn(),
  listSkills: vi.fn(),
  downloadSkillPoolSkill: vi.fn(),
  loadAgents: vi.fn(),
}));

const translate = (key: string) => key;

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: translate,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/api/modules/agents", () => ({
  agentsApi: mocks,
}));

vi.mock("@/api/modules/skill", () => ({
  skillApi: mocks,
  invalidateSkillCache: vi.fn(),
}));

vi.mock("./useAgents", () => ({
  useAgents: () => ({ agents: [mocks.agent], loading: false, ...mocks }),
}));

vi.mock("@/stores/agentStore", () => ({
  useAgentStore: () => ({
    selectedAgent: "default",
    setSelectedAgent: vi.fn(),
  }),
}));

vi.mock("./components/CopyAgentModal", () => ({ CopyAgentModal: () => null }));

vi.mock("./components/LightweightAgentConfigModal", () => ({
  LightweightAgentConfigModal: () => null,
}));

vi.mock("./components/AgentBackendFields", () => ({
  AgentBackendFields: () => (
    <Form.Item name="backend">
      <Radio.Group
        options={[
          { label: "Native backend", value: "qwenpaw" },
          { label: "External backend", value: "codex" },
        ]}
      />
    </Form.Item>
  ),
}));

const configWithMemory = {
  ...mocks.agent,
  running: {
    memory_manager_backend: "remelight",
    light_context_config: { strategy: "scroll" },
    reme_light_memory_config: {
      auto_memory_interval: 5,
      memory_search_enabled: true,
      auto_memory_search_config: { enabled: false },
      dream_cron_enabled: true,
    },
  },
};

describe("agent memory switches", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAgent.mockResolvedValue(configWithMemory);
    mocks.createAgent.mockResolvedValue({ id: "new-agent" });
    mocks.updateAgent.mockResolvedValue(configWithMemory);
    mocks.updateMemorySettings.mockResolvedValue(configWithMemory);
    mocks.listSkillPoolSkills.mockResolvedValue([]);
    mocks.listSkills.mockResolvedValue([]);
    mocks.downloadSkillPoolSkill.mockResolvedValue({});
    mocks.loadAgents.mockResolvedValue(undefined);
  });

  it("sends memory switches when creating an agent", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AgentsPage />);
    await user.click(screen.getByRole("button", { name: "agent.create" }));

    const memorySwitch = await screen.findByRole("switch", {
      name: "agent.memoryControls.memoryEnabled",
    });
    await user.click(memorySwitch);
    await user.type(screen.getByLabelText("agent.name"), "New Agent");
    await user.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      expect(mocks.createAgent).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "New Agent",
          memory_controls: expect.objectContaining({
            memory_enabled: false,
          }),
        }),
      );
    });
  });

  it("patches memory switches when editing an agent", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AgentsPage />);
    await user.click(screen.getByRole("button", { name: "common.edit" }));
    await screen.findByText("agent.editTitle");

    await user.click(
      await screen.findByRole("switch", {
        name: "agent.memoryControls.memorySearchEnabled",
      }),
    );
    await user.click(screen.getByRole("button", { name: "common.save" }));

    await waitFor(() => {
      expect(mocks.updateAgent).toHaveBeenCalledWith(
        "existing-agent",
        expect.objectContaining({ name: "Existing Agent" }),
      );
      expect(mocks.updateMemorySettings).toHaveBeenCalledWith(
        "existing-agent",
        expect.objectContaining({ memory_search_enabled: false }),
      );
    });
  });
});
