import { describe, expect, it } from 'vitest'
import { tasksStatus, hostSupport, pickLocale, verbexNeedsUpdate } from '../src/provider/hostSupport'
import { HOST_ADVERTISEMENT } from '../src/provider/protocol'

const advertising = (value: unknown, asGetter = false) => {
  const instance = {}
  Object.defineProperty(
    instance,
    HOST_ADVERTISEMENT,
    asGetter ? { get: () => value, enumerable: false } : { value, enumerable: false },
  )
  return instance
}
const good = { protocol: 'agentinterop', contracts: ['host-capabilities-v1'], hostVersion: '1.0.0' }
const app = (plugins: Record<string, unknown>, enabled = Object.keys(plugins)) => ({ plugins: { plugins, enabledPlugins: new Set(enabled) } })

describe('hostSupport', () => {
  it('supported only for an own data property with the contract listed', () => {
    expect(hostSupport(app({ verbex: advertising(good) }))).toBe('supported')
    expect(hostSupport(app({ verbex: advertising({ ...good, contracts: ['other'] }) }))).toBe('not_found')
    expect(hostSupport(app({ verbex: advertising({ ...good, protocol: 'x' }) }))).toBe('not_found')
    expect(hostSupport(app({ verbex: advertising({ ...good, contracts: 'host-capabilities-v1' }) }))).toBe('not_found')
    expect(hostSupport(app({ verbex: {} }))).toBe('not_found')
  })
  it('never runs a getter', () => {
    let ran = false
    const instance = {}
    Object.defineProperty(instance, HOST_ADVERTISEMENT, { get: () => ((ran = true), good) })
    expect(hostSupport(app({ verbex: instance }))).toBe('not_found')
    expect(ran).toBe(false)
    expect(hostSupport(app({ verbex: advertising(good, true) }))).toBe('not_found')
  })
  it('is unknown without a plugin registry', () => {
    expect(hostSupport(undefined)).toBe('unknown')
    expect(hostSupport({})).toBe('unknown')
  })
})

describe('verbexNeedsUpdate', () => {
  it('is true only when Verbex is enabled but does not advertise', () => {
    expect(verbexNeedsUpdate(app({ verbex: {} }))).toBe(true)
    expect(verbexNeedsUpdate(app({ verbex: advertising(good) }))).toBe(false)
    expect(verbexNeedsUpdate(app({ verbex: {} }, []))).toBe(false)
    expect(verbexNeedsUpdate(app({ 'obsidian-tasks-plugin': {} }))).toBe(false)
    expect(verbexNeedsUpdate({})).toBe(false)
  })
})

describe('tasksStatus', () => {
  const api = { executeToggleTaskDoneCommand: () => '- [x] a' }
  const tasks = (extra: Record<string, unknown>) => ({ manifest: { version: '8.6.0' }, ...extra })
  it('reports missing, api_unavailable and ready', () => {
    expect(tasksStatus(app({}, []))).toEqual({ state: 'missing' })
    expect(tasksStatus(app({ 'obsidian-tasks-plugin': tasks({ apiV1: api }) }, []))).toEqual({ state: 'missing' })
    expect(tasksStatus(app({ 'obsidian-tasks-plugin': tasks({}) }))).toEqual({ state: 'api_unavailable', version: '8.6.0', missing: ['apiV1'] })
    expect(tasksStatus(app({ 'obsidian-tasks-plugin': tasks({ apiV1: {} }) }))).toEqual({ state: 'api_unavailable', version: '8.6.0', missing: ['apiV1.executeToggleTaskDoneCommand'] })
    expect(tasksStatus(app({ 'obsidian-tasks-plugin': tasks({ apiV1: { executeToggleTaskDoneCommand: 1 } }) }))).toEqual({ state: 'api_unavailable', version: '8.6.0', missing: ['apiV1.executeToggleTaskDoneCommand'] })
    expect(tasksStatus(app({ 'obsidian-tasks-plugin': tasks({ apiV1: api }) }))).toEqual({ state: 'ready', version: '8.6.0', api })
  })
  it('reports an enabled plugin that has no instance yet as not_loaded', () => {
    const registry = { plugins: { plugins: {}, enabledPlugins: new Set(['obsidian-tasks-plugin']) } }
    expect(tasksStatus(registry)).toEqual({ state: 'not_loaded', version: undefined })
  })
  it('reads apiV1 as a getter on every call and never throws', () => {
    let reads = 0
    const plugin = tasks({})
    Object.defineProperty(plugin, 'apiV1', { get: () => (reads++, api) })
    const registry = app({ 'obsidian-tasks-plugin': plugin })
    expect(tasksStatus(registry).state).toBe('ready')
    expect(tasksStatus(registry).state).toBe('ready')
    expect(reads).toBe(2)
    const throwing = tasks({})
    Object.defineProperty(throwing, 'apiV1', { get: () => { throw new Error('x') } })
    expect(tasksStatus(app({ 'obsidian-tasks-plugin': throwing }))).toEqual({
      state: 'api_unavailable',
      version: '8.6.0',
      missing: ['apiV1'],
    })
    const throwingMemberApi = {}
    Object.defineProperty(throwingMemberApi, 'executeToggleTaskDoneCommand', {
      get: () => {
        throw new Error('member boom')
      },
    })
    expect(tasksStatus(app({ 'obsidian-tasks-plugin': tasks({ apiV1: throwingMemberApi }) }))).toEqual({
      state: 'api_unavailable',
      version: '8.6.0',
      missing: ['apiV1.executeToggleTaskDoneCommand'],
    })
    const throwingManifest = { apiV1: api }
    Object.defineProperty(throwingManifest, 'manifest', {
      get: () => {
        throw new Error('manifest boom')
      },
    })
    expect(tasksStatus(app({ 'obsidian-tasks-plugin': throwingManifest }))).toEqual({
      state: 'ready',
      version: undefined,
      api,
    })
    const throwingPluginsRegistry = {
      plugins: {
        enabledPlugins: new Set(['obsidian-tasks-plugin']),
        get plugins(): never {
          throw new Error('plugins boom')
        },
      },
    }
    expect(tasksStatus(throwingPluginsRegistry)).toEqual({
      state: 'api_unavailable',
      missing: ['apiV1'],
    })
    const hostile = { plugins: { get enabledPlugins(): never { throw new Error('x') } } }
    expect(tasksStatus(hostile)).toEqual({ state: 'missing' })
  })
})

describe('pickLocale', () => {
  it('maps Obsidian language codes', () => {
    expect(pickLocale('ko')).toBe('ko')
    expect(pickLocale('KO-KR')).toBe('ko')
    expect(pickLocale('en')).toBe('en')
    expect(pickLocale('ja')).toBe('en')
    expect(pickLocale(undefined)).toBe('en')
  })
})
