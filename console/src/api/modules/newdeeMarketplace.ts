import { getApiToken, getApiUrl } from "../config";
import { request } from "../request";
import {
  fetchPlugins,
  setPluginEnabled,
  uninstallPlugin,
  uploadPlugin,
  type InstallPluginResult,
  type PluginInfo,
} from "./plugin";

export interface CatalogPlugin {
  id: string;
  name: string;
  version: string;
  type: string;
  author: string;
  description: string;
  changelog: string;
  min_qwenpaw_version: string;
  has_frontend: boolean;
  download_url: string;
  filename: string;
  sha256: string;
  size: number;
  conflicts: string[];
}

export interface CatalogResponse {
  ok: boolean;
  catalog_url: string;
  updated_at: string;
  plugins: CatalogPlugin[];
}

export interface PrepareResponse {
  ok: boolean;
  token: string;
  plugin_id: string;
  version: string;
  zip_path: string;
  plugin_dir: string;
  filename: string;
  sha256: string;
  has_frontend: boolean;
  conflicts: string[];
  changelog: string;
}

async function installPreparedPlugin(
  prepared: PrepareResponse,
): Promise<InstallPluginResult> {
  const token = getApiToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(getApiUrl("/plugins/install"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      source: prepared.plugin_dir || prepared.zip_path,
      force: true,
    }),
  });

  if (response.ok) {
    return (await response.json()) as InstallPluginResult;
  }

  if (response.status === 404 || response.status === 405) {
    const blobHeaders: Record<string, string> = {};
    if (token) blobHeaders.Authorization = `Bearer ${token}`;
    const blobRes = await fetch(
      getApiUrl(
        `/newdee-marketplace/staged/${encodeURIComponent(prepared.token)}`,
      ),
      { headers: blobHeaders },
    );
    if (!blobRes.ok) {
      throw new Error(`下载暂存安装包失败（HTTP ${blobRes.status}）`);
    }
    const blob = await blobRes.blob();
    const file = new File([blob], prepared.filename, {
      type: "application/zip",
    });
    return uploadPlugin(file);
  }

  let message = `安装插件失败（HTTP ${response.status}）`;
  try {
    const text = await response.text();
    if (text) {
      const parsed = JSON.parse(text);
      const detail = parsed?.detail ?? parsed;
      if (typeof detail === "string") message = detail;
      else if (typeof detail?.message === "string") message = detail.message;
      else if (typeof detail?.detail === "string") message = detail.detail;
    }
  } catch {
    /* keep fallback */
  }
  throw new Error(message);
}

export const newdeeMarketplaceApi = {
  getCatalog: (refresh = true) =>
    request<CatalogResponse>(
      `/newdee-marketplace/catalog?refresh=${refresh ? "1" : "0"}`,
    ),

  prepare: (pluginId: string) =>
    request<PrepareResponse>("/newdee-marketplace/prepare", {
      method: "POST",
      body: JSON.stringify({ plugin_id: pluginId }),
    }),

  cleanup: (token: string) =>
    request<{ ok: boolean; removed: boolean }>("/newdee-marketplace/cleanup", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),

  async installCatalogPlugin(
    plugin: CatalogPlugin,
    installedPlugins: PluginInfo[],
    onStage?: (stage: string) => void,
  ): Promise<InstallPluginResult> {
    onStage?.("正在下载并校验安装包…");
    const prepared = await this.prepare(plugin.id);

    const installedIds = new Set(installedPlugins.map((item) => item.id));
    try {
      for (const conflictId of prepared.conflicts || []) {
        if (conflictId && installedIds.has(conflictId)) {
          onStage?.(`正在清理旧版本冲突插件 ${conflictId}…`);
          await uninstallPlugin(conflictId).catch(() => undefined);
        }
      }

      onStage?.("正在安装并加载插件…");
      const result = await installPreparedPlugin(prepared);

      try {
        const refreshed = await fetchPlugins();
        const current = refreshed.find((item) => item.id === plugin.id);
        if (current && !current.enabled) {
          await setPluginEnabled(plugin.id, true);
        }
      } catch {
        /* ignore enable check error; main install already succeeded */
      }

      return result;
    } finally {
      await this.cleanup(prepared.token).catch(() => undefined);
    }
  },
};
