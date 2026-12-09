import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "antd";
import { useRequest } from "ahooks";
import { useAppMessage } from "@/hooks/useAppMessage";
import {
  fetchPlugins,
  type PluginInfo,
  type PluginUpdateInfo,
  uninstallPlugin,
  setPluginEnabled,
  repairPluginDependencies,
} from "@/api/modules/plugin";
import {
  newdeeMarketplaceApi,
  type CatalogPlugin,
} from "@/api/modules/newdeeMarketplace";
import { compareVersions } from "@/layouts/constants";
import { reloadFrontendPlugin, reloadPawApp } from "@/plugins/usePluginLoader";
import { refreshHarnessCatalog } from "@/plugins/harnesses";
import { removePluginRuntime } from "@/plugins/pluginRuntimeCleanup";
import { removePluginAppState } from "@/os/osCleanup";
import { runPluginInstall } from "../dependencyUpgrade";

const BUILTIN_HUB_PLUGIN_IDS = new Set([
  "aliyun-hub",
  "clawhub-hub",
  "modelscope-hub",
  "qwenpaw-hub",
]);

async function reloadInstalledPluginRuntime(plugin: PluginInfo): Promise<void> {
  if (!plugin.frontend_entry) return;
  if (plugin.plugin_type === "app") {
    await reloadPawApp(plugin.id);
    return;
  }
  await reloadFrontendPlugin(plugin.id);
}

export function usePluginManager() {
  const { t } = useTranslation();
  const { message } = useAppMessage();
  const [enablingId, setEnablingId] = useState<string | null>(null);
  const [uninstallingId, setUninstallingId] = useState<string | null>(null);
  const [catalogPlugins, setCatalogPlugins] = useState<CatalogPlugin[]>([]);
  const [catalogError, setCatalogError] = useState("");
  const [updatesLoading, setUpdatesLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [updatingAll, setUpdatingAll] = useState(false);
  const catalogFetchIdRef = useRef(0);

  const {
    data: rawPlugins,
    loading,
    refresh,
  } = useRequest(fetchPlugins, {
    onError: () => message.error(t("pluginManager.loadFailed")),
  });

  const plugins = useMemo(
    () =>
      rawPlugins?.filter((plugin) => !BUILTIN_HUB_PLUGIN_IDS.has(plugin.id)),
    [rawPlugins],
  );

  const loadCatalog = useCallback(async (forceRefresh = true) => {
    const fetchId = ++catalogFetchIdRef.current;
    setUpdatesLoading(true);
    setCatalogError("");
    try {
      const res = await newdeeMarketplaceApi.getCatalog(forceRefresh);
      if (fetchId !== catalogFetchIdRef.current) return;
      setCatalogPlugins(res.plugins || []);
    } catch (err) {
      if (fetchId !== catalogFetchIdRef.current) return;
      setCatalogError(
        err instanceof Error ? err.message : "加载新小蝶插件市场失败",
      );
    } finally {
      if (fetchId === catalogFetchIdRef.current) {
        setUpdatesLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadCatalog(true);
    return () => {
      catalogFetchIdRef.current += 1;
    };
  }, [loadCatalog]);

  const [updates, setUpdates] = useState<Map<string, PluginUpdateInfo>>(
    new Map(),
  );

  useEffect(() => {
    const installed = plugins ?? [];
    if (installed.length === 0 || catalogPlugins.length === 0) {
      setUpdates(new Map());
      return;
    }
    const nextUpdates = new Map<string, PluginUpdateInfo>();
    const byId = new Map(catalogPlugins.map((entry) => [entry.id, entry]));
    for (const plugin of installed) {
      const entry = byId.get(plugin.id);
      if (!entry) continue;
      if (compareVersions(entry.version, plugin.version) <= 0) continue;
      nextUpdates.set(plugin.id, {
        version: entry.version,
        source: entry.download_url,
        name: entry.name,
      });
    }
    setUpdates(nextUpdates);
  }, [catalogPlugins, plugins]);

  const refreshUpdates = useCallback(async () => {
    await Promise.all([refresh(), loadCatalog(true)]);
  }, [loadCatalog, refresh]);

  const updateOne = useCallback(
    async (plugin: PluginInfo) => {
      const entry = catalogPlugins.find((item) => item.id === plugin.id);
      const update = updates.get(plugin.id);
      if (!entry || !update || updatingId !== null || updatingAll) return;
      setUpdatingId(plugin.id);
      try {
        const result = await runPluginInstall(
          () =>
            newdeeMarketplaceApi.installCatalogPlugin(entry, rawPlugins ?? []),
          t,
        );
        if (result === null) return;
        await reloadInstalledPluginRuntime(plugin);
        message.success(t("pluginManager.updateSuccess"));
      } catch (err) {
        message.error(
          err instanceof Error ? err.message : t("pluginManager.updateFailed"),
        );
      } finally {
        await refresh();
        setUpdatingId(null);
      }
    },
    [
      catalogPlugins,
      message,
      rawPlugins,
      refresh,
      t,
      updates,
      updatingAll,
      updatingId,
    ],
  );

  const updateAll = useCallback(async () => {
    if (updatingAll || updatingId !== null || updates.size === 0) return;
    setUpdatingAll(true);
    const completedIds = new Set<string>();
    const failedPluginNames: string[] = [];
    let cancelled = false;
    try {
      for (const plugin of plugins ?? []) {
        const update = updates.get(plugin.id);
        const entry = catalogPlugins.find((item) => item.id === plugin.id);
        if (!update || !entry) continue;
        setUpdatingId(plugin.id);
        try {
          const result = await runPluginInstall(
            () =>
              newdeeMarketplaceApi.installCatalogPlugin(
                entry,
                rawPlugins ?? [],
              ),
            t,
          );
          if (result === null) {
            cancelled = true;
            break;
          }
          await reloadInstalledPluginRuntime(plugin);
          completedIds.add(plugin.id);
          setUpdates((current) => {
            const next = new Map(current);
            next.delete(plugin.id);
            return next;
          });
        } catch (error) {
          failedPluginNames.push(
            error instanceof Error && error.message
              ? `${plugin.name}: ${error.message}`
              : plugin.name,
          );
        }
      }
      if (cancelled) return;
      if (failedPluginNames.length === 0) {
        message.success(t("pluginManager.updateAllSuccess"));
      } else {
        message.error(
          t("pluginManager.updateAllResult", {
            succeeded: completedIds.size,
            failed: failedPluginNames.length,
            names: failedPluginNames.join(", "),
          }),
        );
      }
    } finally {
      if (completedIds.size > 0) {
        setUpdates((current) => {
          const next = new Map(current);
          for (const id of completedIds) next.delete(id);
          return next;
        });
      }
      try {
        await refresh();
      } finally {
        setUpdatingId(null);
        setUpdatingAll(false);
      }
    }
  }, [
    catalogPlugins,
    message,
    plugins,
    rawPlugins,
    refresh,
    t,
    updatingAll,
    updatingId,
    updates,
  ]);

  const changeActivation = useCallback(
    async (plugin: PluginInfo, action: "enable" | "repair" | "disable") => {
      if (enablingId !== null) return;
      setEnablingId(plugin.id);
      const failureKey = `pluginManager.${action}Failed`;
      try {
        if (action === "repair") {
          const result = await runPluginInstall(
            () => repairPluginDependencies(plugin.id),
            t,
          );
          if (result === null) return;
          const active =
            "status" in result
              ? result.enabled && result.status === "active"
              : result.loaded;
          if (!active)
            throw new Error(
              ("diagnostics" in result && result.diagnostics.join("\n")) ||
                t(failureKey),
            );
        } else {
          const result = await setPluginEnabled(plugin.id, action === "enable");
          if (action === "enable") {
            if (
              !result.loaded ||
              !result.enabled ||
              (result.status && result.status !== "active")
            )
              throw new Error(t(failureKey));
          } else {
            if (
              result.enabled ||
              result.loaded ||
              result.needs_restart ||
              result.clean === false
            )
              throw new Error(result.errors?.join("\n") || t(failureKey));
          }
        }
        if (action === "disable") removePluginRuntime(plugin.id);
        else await reloadInstalledPluginRuntime(plugin);
        message.success(
          t(
            action === "disable"
              ? "pluginManager.disableSuccess"
              : "pluginManager.enableSuccess",
          ),
        );
      } catch (err) {
        message.error(err instanceof Error ? err.message : t(failureKey));
      } finally {
        try {
          await refreshHarnessCatalog().catch(() => {});
          await refresh();
        } finally {
          setEnablingId(null);
        }
      }
    },
    [enablingId, message, refresh, t],
  );
  const enableOne = (plugin: PluginInfo) => changeActivation(plugin, "enable");
  const repairOne = (plugin: PluginInfo) => changeActivation(plugin, "repair");
  const disableOne = (plugin: PluginInfo) =>
    changeActivation(plugin, "disable");

  const handleUninstall = useCallback(
    (plugin: PluginInfo) => {
      Modal.confirm({
        title: t("pluginManager.confirmTitle"),
        content: t("pluginManager.uninstallConfirm", { name: plugin.name }),
        okType: "danger",
        okText: t("pluginManager.uninstall"),
        cancelText: t("common.cancel"),
        onOk: async () => {
          setUninstallingId(plugin.id);
          try {
            await uninstallPlugin(plugin.id);
            if (plugin.plugin_type === "app") {
              removePluginAppState(plugin.id);
            } else {
              removePluginRuntime(plugin.id);
            }
            message.success(t("pluginManager.uninstallSuccess"));
            await refresh();
          } catch (err) {
            const msg =
              err instanceof Error
                ? err.message
                : t("pluginManager.uninstallFailed");
            message.error(msg);
          } finally {
            setUninstallingId(null);
          }
        },
      });
    },
    [message, t, refresh],
  );

  return {
    plugins,
    loading,
    refresh,
    refreshUpdates,
    catalogPlugins,
    catalogError,
    uninstallingId,
    handleUninstall,
    enablingId,
    enableOne,
    repairOne,
    disableOne,
    updates,
    updatesLoading,
    updatingId,
    updatingAll,
    updateOne,
    updateAll,
  };
}
