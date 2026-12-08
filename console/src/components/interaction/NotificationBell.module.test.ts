import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const badgeStylesSource = readFileSync(
  join(
    process.cwd(),
    "src/components/interaction/NotificationBell.module.less",
  ),
  "utf8",
);

describe("NotificationBell badge styling", () => {
  it("uses inverse white text on the accent unread badge", () => {
    expect(badgeStylesSource).toContain("background: var(--app-accent);");
    expect(badgeStylesSource).toContain("color: var(--app-text-inverse);");
    expect(badgeStylesSource).not.toContain("#23180e");
  });
});
