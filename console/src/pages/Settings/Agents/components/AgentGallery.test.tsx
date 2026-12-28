import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/common_setup";
import { AgentGallery } from "./AgentGallery";
import type { AgentSummary } from "@/api/types/agents";
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
describe("AgentGallery", () => {
  it("keeps default-agent protections while allowing copying and editing from detail", async () => {
    const edit = vi.fn();
    const copy = vi.fn();
    renderWithProviders(
      <AgentGallery
        agents={[
          {
            id: "default",
            name: "Default",
            description: "Description",
            workspace_dir: "/workspace",
            enabled: true,
            backend: "qwenpaw",
            startup_status: "running",
          } as AgentSummary,
        ]}
        loading={false}
        reordering={false}
        onEdit={edit}
        onCopy={copy}
        onDelete={vi.fn()}
        onToggle={vi.fn()}
        onPin={vi.fn()}
        onReorder={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "agent.dragHandleTooltip" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "common.edit" })).toBeEnabled();
    fireEvent.click(
      screen.getByRole("button", { name: /agent.modelPlaceholder/ }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByRole("button", { name: "common.edit" })).toBeEnabled();
    expect(
      dialog.getByRole("button", { name: "common.disable" }),
    ).toBeDisabled();
    expect(
      dialog.getByRole("button", { name: "common.delete" }),
    ).toBeDisabled();
    fireEvent.click(dialog.getByRole("button", { name: "common.copy" }));
    expect(copy).toHaveBeenCalledWith(
      expect.objectContaining({ id: "default" }),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "common.edit" })[0]);
    expect(edit).toHaveBeenCalledWith(
      expect.objectContaining({ id: "default" }),
    );
  });
  it("keeps pin actions and backend identities in the active gallery", () => {
    const onPin = vi.fn();
    renderWithProviders(
      <AgentGallery
        agents={[
          { id: "native", name: "Native", backend: "qwenpaw", pinned: false },
          { id: "external", name: "External", backend: "codex", pinned: true },
        ].map(
          (agent) =>
            ({
              ...agent,
              description: "",
              workspace_dir: "",
              enabled: true,
            }) as AgentSummary,
        )}
        loading={false}
        reordering={false}
        onEdit={vi.fn()}
        onCopy={vi.fn()}
        onDelete={vi.fn()}
        onToggle={vi.fn()}
        onPin={onPin}
        onReorder={vi.fn()}
      />,
    );
    expect(screen.getByText("新小蝶")).toBeVisible();
    expect(screen.getAllByText("codex").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "agent.pinAgent" }));
    expect(onPin).toHaveBeenLastCalledWith("native", false);
    fireEvent.click(screen.getByRole("button", { name: "agent.unpinAgent" }));
    expect(onPin).toHaveBeenLastCalledWith("external", true);
  });

  it("uses the latest action callback after a parent rerender", () => {
    const firstCopy = vi.fn();
    const nextCopy = vi.fn();
    const agent = {
      id: "sample",
      name: "Sample",
      description: "",
      workspace_dir: "/sample",
      enabled: true,
      backend: "qwenpaw",
    } as AgentSummary;
    const props = {
      agents: [agent],
      loading: false,
      reordering: false,
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      onToggle: vi.fn(),
      onPin: vi.fn(),
      onReorder: vi.fn(),
    };
    const view = renderWithProviders(
      <AgentGallery {...props} onCopy={firstCopy} />,
    );
    view.rerender(<AgentGallery {...props} onCopy={nextCopy} />);
    fireEvent.click(screen.getByRole("button", { name: "common.copy" }));
    expect(firstCopy).not.toHaveBeenCalled();
    expect(nextCopy).toHaveBeenCalledWith(agent);
  });

  it("distinguishes enabled and disabled cards and actions", () => {
    const agents = [
      {
        id: "enabled",
        name: "Enabled",
        enabled: true,
        startup_status: "running",
      },
      {
        id: "disabled",
        name: "Disabled",
        enabled: false,
        startup_status: "starting",
      },
    ].map(
      (agent) =>
        ({
          ...agent,
          description: "",
          workspace_dir: "",
          backend: "qwenpaw",
        }) as AgentSummary,
    );

    renderWithProviders(
      <AgentGallery
        agents={agents}
        loading={false}
        reordering={false}
        onEdit={vi.fn()}
        onCopy={vi.fn()}
        onDelete={vi.fn()}
        onToggle={vi.fn()}
        onPin={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    expect(
      document.querySelector('[data-agent-status="running"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-agent-status="disabled"]'),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "common.disable" })
        .querySelector(".lucide-power-off"),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "common.enable" })
        .querySelector(".lucide-power"),
    ).not.toBeNull();
    expect(
      screen.getByRole("button", { name: "common.enable" }),
    ).not.toBeDisabled();
  });

  // [NEWDEE] Lightweight agent is a built-in default mode agent and cannot be disabled, deleted, unpinned, or reordered.
  it("disables pin, drag, disable, and delete actions for the built-in lightweight agent while allowing edit and copy", async () => {
    renderWithProviders(
      <AgentGallery
        agents={[
          {
            id: "lightweight",
            name: "快捷智能体",
            description: "Simple chat mode",
            workspace_dir: "/workspace-lightweight",
            enabled: true,
            pinned: true,
            backend: "qwenpaw",
            template_id: "lightweight",
            startup_status: "running",
          } as AgentSummary,
        ]}
        loading={false}
        reordering={false}
        onEdit={vi.fn()}
        onCopy={vi.fn()}
        onDelete={vi.fn()}
        onToggle={vi.fn()}
        onPin={vi.fn()}
        onReorder={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "agent.unpinAgent" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "agent.dragHandleTooltip" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "common.disable" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "common.edit" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "common.copy" })).toBeEnabled();

    fireEvent.click(
      screen.getByRole("button", { name: /agent.modelPlaceholder/ }),
    );
    const dialog = within(await screen.findByRole("dialog"));
    expect(
      dialog.getByRole("button", { name: "common.disable" }),
    ).toBeDisabled();
    expect(
      dialog.getByRole("button", { name: "common.delete" }),
    ).toBeDisabled();
    expect(dialog.getByRole("button", { name: "common.edit" })).toBeEnabled();
  });
});
