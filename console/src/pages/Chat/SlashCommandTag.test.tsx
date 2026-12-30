import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  SlashCommandTag,
  isSystemSlashCommand,
  parseLeadingSlashCommand,
} from "./SlashCommandTag";

describe("parseLeadingSlashCommand", () => {
  it("parses standalone and argument-bearing slash commands in bubble mode", () => {
    expect(parseLeadingSlashCommand("/skills")).toEqual({
      raw: "/skills",
      command: "skills",
      rest: "",
    });
    expect(
      parseLeadingSlashCommand("/newdee-creator 帮我创建一个应用"),
    ).toEqual({
      raw: "/newdee-creator",
      command: "newdee-creator",
      rest: "帮我创建一个应用",
    });
    expect(parseLeadingSlashCommand("/newdee-creator\n第一行")).toEqual({
      raw: "/newdee-creator",
      command: "newdee-creator",
      rest: "\n第一行",
    });
  });

  it("requires trailing horizontal space in composer mode so mid-typing stays plain text", () => {
    expect(
      parseLeadingSlashCommand("/newdee-creator", {
        requireTrailingSpace: true,
      }),
    ).toBeNull();
    expect(
      parseLeadingSlashCommand("/newdee-creator ", {
        requireTrailingSpace: true,
      }),
    ).toEqual({
      raw: "/newdee-creator ",
      command: "newdee-creator",
      rest: "",
    });
    expect(
      parseLeadingSlashCommand("/newdee-creator 帮我做插件", {
        requireTrailingSpace: true,
      }),
    ).toEqual({
      raw: "/newdee-creator ",
      command: "newdee-creator",
      rest: "帮我做插件",
    });
  });

  it("ignores POSIX file paths, numeric prefixes, and plain text", () => {
    expect(parseLeadingSlashCommand("/Users/demo/app.ts")).toBeNull();
    expect(parseLeadingSlashCommand("/2026-12-30 日报")).toBeNull();
    expect(parseLeadingSlashCommand("hello /newdee-creator")).toBeNull();
    expect(parseLeadingSlashCommand("/")).toBeNull();
  });

  it("distinguishes built-in system commands from skills", () => {
    expect(isSystemSlashCommand("clear")).toBe(true);
    expect(isSystemSlashCommand("mission")).toBe(true);
    expect(isSystemSlashCommand("newdee-creator")).toBe(false);
  });

  it("renders tag label without leading slash and keeps full slash command in title", () => {
    render(<SlashCommandTag command="newdee-creator" variant="bubble" />);
    const label = screen.getByText("newdee-creator");
    expect(label).toBeVisible();
    expect(label.closest("[data-slash-command-tag]")).toHaveAttribute(
      "title",
      "/newdee-creator",
    );
  });
});
