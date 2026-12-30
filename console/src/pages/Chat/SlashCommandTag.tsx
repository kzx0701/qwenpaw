// [NEWDEE] Unified WorkBuddy-style pill Tag component and parser for leading
// slash commands & skills across composer, message queue, and user bubbles.
import { Terminal, Wand2 } from "lucide-react";
import styles from "./SlashCommandTag.module.less";

export interface ParsedLeadingSlashCommand {
  /** Exact raw leading slice preserved for serialization (includes trailing space in composer mode). */
  raw: string;
  /** Command or skill name without the leading "/". */
  command: string;
  /** Remaining user prompt text after the command separator. */
  rest: string;
}

const SYSTEM_SLASH_COMMANDS = new Set([
  "new",
  "clear",
  "compact",
  "skills",
  "mission",
  "goal",
  "advisor",
  "coding",
  "omp",
]);

const COMPOSER_SLASH_PATTERN =
  /^(\/([a-zA-Z][a-zA-Z0-9_-]{0,63})([ \t]))([\s\S]*)$/;
const MESSAGE_SLASH_PATTERN =
  /^(\/([a-zA-Z][a-zA-Z0-9_-]{0,63}))(?:(\s+)([\s\S]*))?$/;

export function isSystemSlashCommand(command: string): boolean {
  return SYSTEM_SLASH_COMMANDS.has(command.toLowerCase());
}

/**
 * Parse a leading `/command` token from user input or a sent user message.
 *
 * - `requireTrailingSpace: true` (composer): only matches once the command is
 *   followed by a space/tab so mid-typing filters like `/new` remain editable.
 * - `requireTrailingSpace: false` (default, user bubble & queue): also matches
 *   standalone commands like `/skills` or `/clear`.
 * - Rejects POSIX file paths (`/Users/foo`) and numeric prefixes (`/2026`).
 */
export function parseLeadingSlashCommand(
  value: string,
  options?: { requireTrailingSpace?: boolean },
): ParsedLeadingSlashCommand | null {
  if (!value || value[0] !== "/") return null;

  if (options?.requireTrailingSpace) {
    const match = value.match(COMPOSER_SLASH_PATTERN);
    if (!match) return null;
    return {
      raw: match[1],
      command: match[2],
      rest: match[4] ?? "",
    };
  }

  const match = value.match(MESSAGE_SLASH_PATTERN);
  if (!match) return null;

  const separator = match[3] ?? "";
  const body = match[4] ?? "";
  // Preserve explicit line breaks (e.g. "/newdee-creator\n第一点") while
  // stripping a single horizontal separating space.
  const rest = separator.includes("\n")
    ? `${separator.replace(/^[^\n]*/, "")}${body}`
    : body;

  return {
    raw: match[1],
    command: match[2],
    rest,
  };
}

export function SlashCommandTag({
  command,
  variant = "bubble",
}: {
  command: string;
  variant?: "bubble" | "queue";
}) {
  const isSystem = isSystemSlashCommand(command);
  const Icon = isSystem ? Terminal : Wand2;
  const iconSize = variant === "queue" ? 11 : 13;

  return (
    <span
      className={`${styles.tag} ${styles[variant]} ${
        isSystem ? styles.system : styles.skill
      }`}
      data-slash-command-tag={command}
      title={`/${command}`}
    >
      <Icon size={iconSize} className={styles.icon} aria-hidden="true" />
      <span className={styles.label}>{command}</span>
    </span>
  );
}
