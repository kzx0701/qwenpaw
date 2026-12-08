import { pluginSystem } from "./hostExternals";
import { chatExtensions } from "./registry/chatExtensions";
import { menuRegistry, routeRegistry, slotRegistry } from "./registry/store";
import { memoryBackendRegistry } from "./memoryBackends";
import { harnessRegistry } from "./harnesses";
import { settingsSearchRegistry } from "./settingsSearch";

/** Tracks frontend plugin versions already evaluated in this window session. */
export const executedPluginVersions = new Map<string, string>();

/** Remove every host-managed registration owned by one frontend plugin. */
export function removePluginRuntime(pluginId: string): void {
  executedPluginVersions.delete(pluginId);
  menuRegistry.removeBySource(pluginId);
  routeRegistry.removeBySource(pluginId);
  slotRegistry.removeBySource(pluginId);
  pluginSystem.removePlugin(pluginId);
  chatExtensions.disposeAll(pluginId);
  memoryBackendRegistry.removeBySource(pluginId);
  harnessRegistry.disposeAll(pluginId);
  settingsSearchRegistry.removeBySource(pluginId);
}
