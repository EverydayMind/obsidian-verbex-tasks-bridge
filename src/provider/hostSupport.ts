import { TASKS_PLUGIN_ID, HOST_ADVERTISEMENT, HOST_CAPABILITIES_CONTRACT, VERBEX_PLUGIN_ID } from './protocol'

export type HostSupport = 'supported' | 'not_found' | 'unknown'

type PluginRegistry = { plugins?: Record<string, unknown>; enabledPlugins?: Set<string> }
const registryOf = (app: unknown): PluginRegistry | undefined => {
  const registry = (app as { plugins?: PluginRegistry } | undefined)?.plugins
  return registry && typeof registry === 'object' ? registry : undefined
}

/**
 * Feature-detects the Verbex host advertisement (host-capabilities-v1 section 6) without running host code:
 * an own data property of a plugin instance, never a getter. Checked again on every call because Verbex may
 * load after this plugin.
 */
export function hostSupport(app: unknown): HostSupport {
  const plugins = registryOf(app)?.plugins
  if (!plugins || typeof plugins !== 'object') return 'unknown'
  for (const instance of Object.values(plugins)) {
    if (!instance || typeof instance !== 'object') continue
    const descriptor = Object.getOwnPropertyDescriptor(instance, HOST_ADVERTISEMENT)
    if (!descriptor || !('value' in descriptor)) continue
    const advertisement = descriptor.value as { protocol?: unknown; contracts?: unknown }
    if (
      advertisement?.protocol === 'agentinterop' &&
      Array.isArray(advertisement.contracts) &&
      advertisement.contracts.includes(HOST_CAPABILITIES_CONTRACT)
    )
      return 'supported'
  }
  return 'not_found'
}

export function pluginEnabled(app: unknown, id: string): boolean {
  return registryOf(app)?.enabledPlugins?.has(id) === true
}

/** True when a Verbex plugin is enabled but does not advertise host-capabilities-v1 (an older Verbex). */
export function verbexNeedsUpdate(app: unknown): boolean {
  return pluginEnabled(app, VERBEX_PLUGIN_ID) && hostSupport(app) !== 'supported'
}

/** The part of the Tasks plugin apiV1 this Bridge calls. */
export type TasksApiLike = { executeToggleTaskDoneCommand?: unknown }

export type TasksStatus =
  | { state: 'missing' }
  | { state: 'api_unavailable'; version?: string }
  | { state: 'ready'; version?: string; api: { executeToggleTaskDoneCommand(line: string, path: string): unknown } }

/**
 * Reads the Tasks plugin state through the plugin registry. Never throws. apiV1 is a getter on the Tasks plugin
 * (it builds a small object), so it is read here on every call and never cached.
 */
export function tasksStatus(app: unknown): TasksStatus {
  try {
    const registry = registryOf(app)
    if (!registry?.enabledPlugins?.has(TASKS_PLUGIN_ID)) return { state: 'missing' }
    const plugin = registry.plugins?.[TASKS_PLUGIN_ID] as { apiV1?: unknown; manifest?: { version?: unknown } } | undefined
    const version = typeof plugin?.manifest?.version === 'string' ? plugin.manifest.version : undefined
    if (!plugin) return { state: 'api_unavailable', version }
    const api = plugin.apiV1 as TasksApiLike | undefined
    if (!api || typeof api !== 'object' || typeof api.executeToggleTaskDoneCommand !== 'function')
      return { state: 'api_unavailable', version }
    return { state: 'ready', version, api: api as { executeToggleTaskDoneCommand(line: string, path: string): unknown } }
  } catch {
    return { state: 'missing' }
  }
}

export function pickLocale(raw: unknown): 'ko' | 'en' {
  return typeof raw === 'string' && raw.toLowerCase().startsWith('ko') ? 'ko' : 'en'
}
