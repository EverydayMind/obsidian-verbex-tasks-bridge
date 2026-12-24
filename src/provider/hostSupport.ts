import { REQUIRED_API } from './capabilities'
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
export function contractSupport(app: unknown, contract: string): HostSupport {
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
      advertisement.contracts.includes(contract)
    )
      return 'supported'
  }
  return 'not_found'
}

export function hostSupport(app: unknown): HostSupport {
  return contractSupport(app, HOST_CAPABILITIES_CONTRACT)
}

export function pluginEnabled(app: unknown, id: string): boolean {
  return registryOf(app)?.enabledPlugins?.has(id) === true
}

/** True when a Verbex plugin is enabled but does not advertise host-capabilities-v1 (an older Verbex). */
export function verbexNeedsUpdate(app: unknown): boolean {
  return pluginEnabled(app, VERBEX_PLUGIN_ID) && hostSupport(app) !== 'supported'
}

export type TasksStatus =
  | { state: 'missing' }
  /** Enabled in the registry but the plugin instance is not there yet (start-up). Transient. */
  | { state: 'not_loaded'; version?: string }
  /** `missing` lists the absent pieces, e.g. ["apiV1"] or ["apiV1.executeToggleTaskDoneCommand"]. */
  | { state: 'api_unavailable'; version?: string; missing: string[] }
  | { state: 'ready'; version?: string; api: { executeToggleTaskDoneCommand(line: string, path: string): unknown; queryTasks?: (query: string, path?: string) => unknown } }

/**
 * Reads the Tasks plugin state through the plugin registry. Never throws. apiV1 is a getter on the Tasks plugin
 * (it builds a small object), so it is read once per probe and never cached. What counts as "has the API" comes
 * from REQUIRED_API, the same table the availability report uses.
 */
export function tasksStatus(app: unknown): TasksStatus {
  let registry: PluginRegistry | undefined
  try {
    registry = registryOf(app)
    if (!registry?.enabledPlugins?.has(TASKS_PLUGIN_ID)) return { state: 'missing' }
  } catch {
    return { state: 'missing' }
  }

  const need = REQUIRED_API.toggle_done
  let plugin: (Record<string, unknown> & { manifest?: { version?: unknown } }) | undefined
  try {
    plugin = registry.plugins?.[TASKS_PLUGIN_ID] as (Record<string, unknown> & { manifest?: { version?: unknown } }) | undefined
  } catch {
    return { state: 'api_unavailable', missing: [need.object] }
  }
  if (!plugin) return { state: 'not_loaded', version: undefined }

  let version: string | undefined
  try {
    version = typeof plugin.manifest?.version === 'string' ? plugin.manifest.version : undefined
  } catch {
    version = undefined
  }

  let api: Record<string, unknown> | undefined
  try {
    api = plugin[need.object] as Record<string, unknown> | undefined
  } catch {
    return { state: 'api_unavailable', version, missing: [need.object] }
  }
  if (!api || typeof api !== 'object') return { state: 'api_unavailable', version, missing: [need.object] }

  const missing: string[] = []
  for (const member of need.members) {
    try {
      if (typeof api[member] !== 'function') missing.push(`${need.object}.${member}`)
    } catch {
      missing.push(`${need.object}.${member}`)
    }
  }
  if (missing.length) return { state: 'api_unavailable', version, missing }
  return { state: 'ready', version, api: api as { executeToggleTaskDoneCommand(line: string, path: string): unknown; queryTasks?: (query: string, path?: string) => unknown } }
}

export function pickLocale(raw: unknown): 'ko' | 'en' {
  return typeof raw === 'string' && raw.toLowerCase().startsWith('ko') ? 'ko' : 'en'
}
