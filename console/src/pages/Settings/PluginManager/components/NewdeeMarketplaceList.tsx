import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Button, Empty, Input, Spin, Tag, Tooltip, Typography } from "antd";
import { Download, Package, RefreshCw } from "lucide-react";
import {
  newdeeMarketplaceApi,
  type CatalogPlugin,
} from "@/api/modules/newdeeMarketplace";
import type {
  InstallPluginResult,
  PluginInfo,
  PluginType,
} from "@/api/modules/plugin";
import { useAppMessage } from "@/hooks/useAppMessage";
import { useIsMobile } from "@/hooks/useIsMobile";
import { compareVersions } from "@/layouts/constants";
import { PluginTypeTag } from "./PluginTypeTag";
import { PluginViewToggle, type PluginViewMode } from "./PluginViewToggle";
import cardStyles from "./MarketPluginList.module.less";
import rowStyles from "./OfficialPluginList.module.less";
import toolbarStyles from "./PluginListToolbar.module.less";

const { Text } = Typography;

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function NewdeeMarketplaceList({
  initialSearch = "",
  installedPlugins,
  onInstalled,
  catalogPlugins: sharedCatalogPlugins,
  catalogLoading: sharedCatalogLoading,
  catalogError: sharedCatalogError,
  onRefreshCatalog,
}: {
  initialSearch?: string;
  installedPlugins: PluginInfo[];
  onInstalled: (result: InstallPluginResult) => Promise<void> | void;
  catalogPlugins?: CatalogPlugin[];
  catalogLoading?: boolean;
  catalogError?: string;
  onRefreshCatalog?: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const { message } = useAppMessage();
  const isMobile = useIsMobile();

  const useSharedCatalog = sharedCatalogPlugins !== undefined;
  const [localLoading, setLocalLoading] = useState(!useSharedCatalog);
  const [localError, setLocalError] = useState("");
  const [localPlugins, setLocalPlugins] = useState<CatalogPlugin[]>([]);
  const [search, setSearch] = useState(initialSearch);
  const [filter, setFilter] = useState<"all" | "updatable" | "installed">(
    "all",
  );
  const [viewMode, setViewMode] = useState<PluginViewMode>("card");
  const [busyId, setBusyId] = useState("");
  const [busyStage, setBusyStage] = useState("");

  useEffect(() => {
    setSearch(initialSearch);
  }, [initialSearch]);

  const loadCatalog = useCallback(
    async (refresh = true) => {
      if (onRefreshCatalog) {
        await onRefreshCatalog();
        return;
      }
      setLocalLoading(true);
      setLocalError("");
      try {
        const res = await newdeeMarketplaceApi.getCatalog(refresh);
        setLocalPlugins(res.plugins || []);
      } catch (err) {
        setLocalError(
          err instanceof Error ? err.message : "加载新小蝶插件市场失败",
        );
      } finally {
        setLocalLoading(false);
      }
    },
    [onRefreshCatalog],
  );

  useEffect(() => {
    if (useSharedCatalog) return;
    void loadCatalog(true);
  }, [loadCatalog, useSharedCatalog]);

  const loading = useSharedCatalog ? Boolean(sharedCatalogLoading) : localLoading;
  const error = useSharedCatalog ? (sharedCatalogError ?? "") : localError;
  const plugins = useSharedCatalog ? sharedCatalogPlugins : localPlugins;

  const installedById = useMemo(() => {
    const map = new Map<string, PluginInfo>();
    for (const item of installedPlugins) {
      map.set(item.id, item);
    }
    return map;
  }, [installedPlugins]);

  const enriched = useMemo(() => {
    return plugins.map((plugin) => {
      const installed = installedById.get(plugin.id);
      const hasUpdate = Boolean(
        installed && compareVersions(plugin.version, installed.version) > 0,
      );
      return { plugin, installed, hasUpdate };
    });
  }, [installedById, plugins]);

  const updatableCount = useMemo(
    () => enriched.filter((item) => item.hasUpdate).length,
    [enriched],
  );
  const installedCount = useMemo(
    () => enriched.filter((item) => Boolean(item.installed)).length,
    [enriched],
  );

  const visibleItems = useMemo(() => {
    const query = search.trim().toLowerCase();
    return enriched.filter(({ plugin, installed, hasUpdate }) => {
      if (filter === "updatable" && !hasUpdate) return false;
      if (filter === "installed" && !installed) return false;
      if (!query) return true;
      return (
        plugin.name.toLowerCase().includes(query) ||
        plugin.id.toLowerCase().includes(query) ||
        plugin.description.toLowerCase().includes(query)
      );
    });
  }, [enriched, filter, search]);

  const handleInstall = useCallback(
    async (plugin: CatalogPlugin) => {
      if (busyId) return;
      setBusyId(plugin.id);
      setBusyStage("准备安装…");
      try {
        const result = await newdeeMarketplaceApi.installCatalogPlugin(
          plugin,
          installedPlugins,
          setBusyStage,
        );
        await onInstalled(result);
        message.success(`${plugin.name} v${plugin.version} 安装成功`);
      } catch (err) {
        message.error(
          err instanceof Error ? err.message : `安装 ${plugin.name} 失败`,
        );
      } finally {
        setBusyId("");
        setBusyStage("");
      }
    },
    [busyId, installedPlugins, message, onInstalled],
  );

  const renderStatusTag = (installed?: PluginInfo, hasUpdate?: boolean) => {
    if (hasUpdate) {
      return (
        <Tag color="processing" style={{ margin: 0, fontSize: 11 }}>
          可更新
        </Tag>
      );
    }
    if (installed) {
      return (
        <Tag color="success" style={{ margin: 0, fontSize: 11 }}>
          已安装
        </Tag>
      );
    }
    return null;
  };

  const renderActionButton = (
    plugin: CatalogPlugin,
    installed?: PluginInfo,
    hasUpdate?: boolean,
  ) => {
    const isBusy = busyId === plugin.id;
    const disabled = Boolean(busyId) && !isBusy;
    if (hasUpdate) {
      return (
        <Button
          type="primary"
          icon={<Download size={14} />}
          loading={isBusy}
          disabled={disabled}
          onClick={() => void handleInstall(plugin)}
        >
          {isBusy && busyStage ? busyStage : `更新至 v${plugin.version}`}
        </Button>
      );
    }
    if (installed) {
      return (
        <Button
          icon={<RefreshCw size={14} />}
          loading={isBusy}
          disabled={disabled}
          onClick={() => void handleInstall(plugin)}
        >
          {isBusy && busyStage ? busyStage : "重新安装"}
        </Button>
      );
    }
    return (
      <Button
        type="primary"
        icon={<Download size={14} />}
        loading={isBusy}
        disabled={disabled}
        onClick={() => void handleInstall(plugin)}
      >
        {isBusy && busyStage ? busyStage : t("pluginManager.install", "安装")}
      </Button>
    );
  };

  return (
    <div>
      <div className={toolbarStyles.filterRow}>
        <button
          type="button"
          className={`${toolbarStyles.filterTag} ${
            filter === "all" ? toolbarStyles.filterTagActive : ""
          }`}
          onClick={() => setFilter("all")}
        >
          全部 ({enriched.length})
        </button>
        <button
          type="button"
          className={`${toolbarStyles.filterTag} ${
            filter === "updatable" ? toolbarStyles.filterTagActive : ""
          }`}
          onClick={() => setFilter("updatable")}
        >
          可更新 ({updatableCount})
        </button>
        <button
          type="button"
          className={`${toolbarStyles.filterTag} ${
            filter === "installed" ? toolbarStyles.filterTagActive : ""
          }`}
          onClick={() => setFilter("installed")}
        >
          已安装 ({installedCount})
        </button>
      </div>

      <div className={toolbarStyles.controlRow}>
        <Input
          allowClear
          className={toolbarStyles.search}
          placeholder={t("pluginManager.filterByName")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className={toolbarStyles.controlActions}>
          <Button
            type="default"
            className={toolbarStyles.iconButton}
            icon={<RefreshCw size={14} />}
            loading={loading}
            disabled={Boolean(busyId)}
            onClick={() => void loadCatalog(true)}
            aria-label={t("pluginManager.catalogRefresh")}
            title={t("pluginManager.catalogRefresh")}
          />
          {!isMobile && (
            <PluginViewToggle value={viewMode} onChange={setViewMode} />
          )}
        </div>
      </div>

      {error ? (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message="无法获取新小蝶插件清单"
          description={error}
          action={
            <Button size="small" onClick={() => void loadCatalog(true)}>
              重试
            </Button>
          }
        />
      ) : null}

      <Spin spinning={loading}>
        {!loading && visibleItems.length === 0 ? (
          <Empty
            image={<Package size={48} strokeWidth={1} />}
            description="暂无符合条件的插件"
            style={{ marginTop: 24 }}
          />
        ) : isMobile || viewMode === "card" ? (
          <div className={cardStyles.cardGrid}>
            {visibleItems.map(({ plugin, installed, hasUpdate }) => {
              const isBusy = busyId === plugin.id;
              const sizeLabel = formatBytes(plugin.size);
              const metaParts = [
                `v${plugin.version}`,
                plugin.author || plugin.id,
                sizeLabel,
              ].filter(Boolean);
              const descriptionText =
                plugin.description || t("market.noDescription");

              return (
                <article
                  key={plugin.id}
                  className={cardStyles.pluginCard}
                  aria-label={plugin.name}
                >
                  <div className={cardStyles.cardTopRow}>
                    <div className={cardStyles.cardIcon}>
                      <Package size={18} />
                    </div>
                    <div className={cardStyles.cardTopActions}>
                      {renderStatusTag(installed, hasUpdate)}
                    </div>
                  </div>

                  <div className={cardStyles.cardTitleRow}>
                    <Text
                      strong
                      ellipsis={{ tooltip: plugin.name }}
                      className={cardStyles.cardTitle}
                    >
                      {plugin.name}
                    </Text>
                    <PluginTypeTag type={(plugin.type || "general") as PluginType} />
                  </div>

                  <Tooltip
                    title={
                      plugin.changelog
                        ? `${descriptionText}\n\n更新说明：${plugin.changelog}`
                        : descriptionText
                    }
                  >
                    <div className={cardStyles.cardDescription}>
                      {descriptionText}
                    </div>
                  </Tooltip>

                  <div
                    className={cardStyles.cardFooter}
                    style={isBusy ? { opacity: 0 } : undefined}
                  >
                    <span className={cardStyles.cardMetadata}>
                      {metaParts.join(" · ")}
                    </span>
                  </div>

                  <div
                    className={cardStyles.cardActions}
                    style={
                      isBusy
                        ? {
                            opacity: 1,
                            pointerEvents: "auto",
                            transform: "translateY(0)",
                          }
                        : undefined
                    }
                  >
                    {renderActionButton(plugin, installed, hasUpdate)}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className={rowStyles.catalogList}>
            {visibleItems.map(({ plugin, installed, hasUpdate }) => {
              const sizeLabel = formatBytes(plugin.size);
              const metaParts = [
                `v${plugin.version}`,
                plugin.author || plugin.id,
                sizeLabel,
              ].filter(Boolean);
              return (
                <div className={rowStyles.catalogRow} key={plugin.id}>
                  <div className={rowStyles.catalogIcon}>
                    <Package size={18} />
                  </div>
                  <div className={rowStyles.catalogInfo}>
                    <div className={rowStyles.catalogNameRow}>
                      <Text strong>{plugin.name}</Text>
                      <PluginTypeTag type={(plugin.type || "general") as PluginType} />
                      {renderStatusTag(installed, hasUpdate)}
                    </div>
                    {plugin.description ? (
                      <div className={rowStyles.catalogDescription}>
                        {plugin.description}
                      </div>
                    ) : null}
                    <div className={rowStyles.catalogMeta}>
                      {metaParts.join(" · ")}
                    </div>
                  </div>
                  <div className={rowStyles.catalogActions}>
                    {renderActionButton(plugin, installed, hasUpdate)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Spin>
    </div>
  );
}
