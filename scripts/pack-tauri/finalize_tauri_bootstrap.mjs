// Vite preserves the source HTML filename for multi-page builds. Tauri expects
// the bundled frontend directory to contain index.html, so rename the small
// desktop bootstrap page after the Vite build.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../..");
// 允许通过 --dist 指定产物目录（Hub 客户端用 dist-tauri-hub，避免覆盖主桌面版）
const distArgIndex = process.argv.indexOf("--dist");
const distName =
  distArgIndex !== -1 && process.argv[distArgIndex + 1]
    ? process.argv[distArgIndex + 1]
    : "dist-tauri";
const distDir = path.join(repoRoot, "console", distName);
// 入口 HTML 名：主桌面版是 tauri.html，Hub 版是 tauri-hub.html
const sourceName = distName === "dist-tauri" ? "tauri.html" : "tauri-hub.html";
const source = path.join(distDir, sourceName);
const target = path.join(distDir, "index.html");

if (!fs.existsSync(source)) {
  throw new Error(`Tauri bootstrap HTML not found: ${source}`);
}

if (fs.existsSync(target)) {
  fs.rmSync(target);
}

fs.renameSync(source, target);
console.log(`Wrote Tauri bootstrap ${target}`);
