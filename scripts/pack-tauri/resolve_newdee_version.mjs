// Derive a monotonically increasing PEP 440 version when building from a
// Newdee release tag such as `newdee-v2.3.0.post1-7` while `src/qwenpaw/__version__.py`
// still carries the base `2.3.0.post1` string. This keeps Tauri updater,
// `/api/version`, and `latest.json` consistent and strictly ordered.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../..");
const versionFile = path.join(repoRoot, "src/qwenpaw/__version__.py");

export function resolveNewdeeVersion(baseVersion, refName) {
  const ref = String(refName || "").trim();
  const tagMatch = ref.match(/^newdee-v(.+)-(\d+)$/);
  if (!tagMatch) {
    return baseVersion;
  }

  const [, tagBase, buildNumRaw] = tagMatch;
  const buildNum = Number.parseInt(buildNumRaw, 10);
  if (!Number.isFinite(buildNum) || buildNum <= 0) {
    return baseVersion;
  }

  // Only synthesize a build post number when __version__.py wasn't already
  // bumped beyond the tag base.
  if (baseVersion !== tagBase) {
    return baseVersion;
  }

  const postMatch = tagBase.match(/^(.+?)\.post(\d+)$/);
  if (postMatch) {
    const [, rootVersion, basePostRaw] = postMatch;
    const basePost = Number.parseInt(basePostRaw, 10);
    return `${rootVersion}.post${basePost * 1000 + buildNum}`;
  }

  return `${tagBase}.post${buildNum}`;
}

function main() {
  const content = fs.readFileSync(versionFile, "utf8");
  const match = content.match(/__version__\s*=\s*"([^"]+)"/);
  if (!match) {
    throw new Error(`Could not read __version__ from ${versionFile}`);
  }
  const baseVersion = match[1];
  const refName =
    process.env.NEWDEE_VERSION_REF || process.env.GITHUB_REF_NAME || "";
  const resolved = resolveNewdeeVersion(baseVersion, refName);
  if (resolved !== baseVersion) {
    const updated = content.replace(
      /__version__\s*=\s*"[^"]+"/,
      `__version__ = "${resolved}"`,
    );
    fs.writeFileSync(versionFile, updated, "utf8");
    console.log(
      `Resolved Newdee release version ${baseVersion} -> ${resolved} (ref=${refName})`,
    );
  } else {
    console.log(`Keeping base version ${baseVersion} (ref=${refName || "none"})`);
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
