/**
 * Format a backend PEP 440 or Tauri SemVer version string for UI display.
 *
 * Packaging encodes `basePost * 1000 + buildNum` (for build numbers 1..99),
 * e.g. `2.3.0.post1013` / `2.3.0+post.1013` -> `2.3.0.post1.13`.
 */
export function formatDisplayVersion(version: string): string {
  const trimmed = version.trim();
  if (!trimmed) return "";

  const match = trimmed.match(/^(v?)(.+?)(?:\.post|\+post\.)(\d+)$/);
  if (!match) return trimmed;

  const [, prefix, root, postRaw] = match;
  const postNum = Number.parseInt(postRaw, 10);
  if (!Number.isFinite(postNum) || postNum < 1000) {
    return trimmed;
  }

  const basePost = Math.floor(postNum / 1000);
  const buildNum = postNum % 1000;
  if (basePost < 1 || buildNum < 1 || buildNum > 99) {
    return trimmed;
  }

  return `${prefix}${root}.post${basePost}.${String(buildNum).padStart(2, "0")}`;
}
