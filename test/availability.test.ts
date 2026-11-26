import { describe, expect, it } from 'vitest'
import { buildDescriptor } from '../src/provider/descriptor'
import { createBridgeRuntime } from '../src/provider/provider'
import { tasksStatus } from '../src/provider/hostSupport'
import { errorOf, fakeApi, ports } from './fakeTasks'

const PATH = 'Projects/Plan.md'
const LINE = '- [ ] Write report'
const registry = (plugin?: unknown, enabled = true) => ({
  plugins: { plugins: plugin ? { 'obsidian-tasks-plugin': plugin } : {}, enabledPlugins: new Set(enabled ? ['obsidian-tasks-plugin'] : []) },
})
const tasksPlugin = (extra: Record<string, unknown>, version = '9.0.0') => ({ manifest: { version }, ...extra })
const api = { executeToggleTaskDoneCommand: () => '- [x] Write report' }

/** A runtime wired like main.ts: the status comes from tasksStatus over a fake plugin registry. */
function wired(app: unknown, locale: 'ko' | 'en' = 'ko', host = true) {
  const runtime = createBridgeRuntime(
    { hostSupported: () => host, tasks: () => tasksStatus(app), locale: () => locale, noteExists: () => true, readNote: async () => LINE },
    '0.1.0',
  )
  const report = () => (runtime.provider.toolAvailability as () => any)()
  const call = () => (runtime.provider.callTool as (n: string, a: unknown) => Promise<any>)('toggle_done', { line: LINE, path: PATH })
  const describe = () => (runtime.provider.describe as () => Promise<any>)()
  return { runtime, report, call, describe }
}

describe('toolAvailability member', () => {
  it('is present only with the host advertisement and removed on dispose, as an own data property', async () => {
    const off = wired(registry(tasksPlugin({ apiV1: api })), 'ko', false)
    expect('toolAvailability' in off.runtime.provider).toBe(false)
    const on = wired(registry(tasksPlugin({ apiV1: api })))
    const descriptor = Object.getOwnPropertyDescriptor(on.runtime.provider, 'toolAvailability')
    expect(descriptor && 'value' in descriptor && typeof descriptor.value === 'function').toBe(true)
    on.runtime.dispose()
    expect('toolAvailability' in on.runtime.provider).toBe(false)
  })
  it('follows the host advertisement as it appears and disappears', async () => {
    let host = false
    const runtime = createBridgeRuntime(
      { ...ports({ api: fakeApi() }), hostSupported: () => host },
      '0.1.0',
    )
    expect('toolAvailability' in runtime.provider).toBe(false)
    host = true
    runtime.syncHostMembers()
    expect('toolAvailability' in runtime.provider).toBe(true)
    host = false
    runtime.syncHostMembers()
    expect('toolAvailability' in runtime.provider).toBe(false)
  })
  it('reports nothing unavailable when Tasks is ready', () => {
    expect(wired(registry(tasksPlugin({ apiV1: api }))).report()).toEqual({ version: 1, unavailable: [] })
  })
})

describe('reasons', () => {
  const only = (report: any) => {
    expect(report.version).toBe(1)
    expect(report.unavailable).toHaveLength(1)
    expect(report.unavailable[0].name).toBe('toggle_done')
    expect(report.unavailable[0].reason.length).toBeLessThanOrEqual(200)
    return report.unavailable[0].reason as string
  }
  it('Tasks off (disabled or not installed)', () => {
    expect(only(wired(registry(undefined, false)).report())).toBe('Tasks가 꺼져 있습니다')
    expect(only(wired(registry(tasksPlugin({ apiV1: api }), false), 'en').report())).toBe('Tasks is turned off')
  })
  it('Tasks enabled but not loaded yet (transient)', () => {
    expect(only(wired(registry(undefined, true)).report())).toBe('Tasks가 아직 불러와지지 않았습니다')
    expect(only(wired(registry(undefined, true), 'en').report())).toBe('Tasks has not finished loading yet')
  })
  it('apiV1 missing, with the installed version', () => {
    expect(only(wired(registry(tasksPlugin({}))).report())).toBe('이 Tasks 판(9.0.0)에는 완료 표시 API(apiV1)가 없습니다')
    expect(only(wired(registry(tasksPlugin({})), 'en').report())).toBe('This Tasks version (9.0.0) has no check-off API (apiV1)')
  })
  it('method missing or not a function', () => {
    expect(only(wired(registry(tasksPlugin({ apiV1: {} }))).report())).toContain('apiV1.executeToggleTaskDoneCommand')
    expect(only(wired(registry(tasksPlugin({ apiV1: { executeToggleTaskDoneCommand: 1 } }), ), 'en').report())).toContain(
      'apiV1.executeToggleTaskDoneCommand',
    )
  })
  it('no version known: the version is left out', () => {
    expect(only(wired(registry({ apiV1: {} })).report())).not.toContain('()')
  })
})

describe('robustness', () => {
  it('never throws, even if a plugin getter or a port throws', () => {
    const plugin = tasksPlugin({})
    Object.defineProperty(plugin, 'apiV1', { get: () => { throw new Error('x') } })
    expect(() => wired(registry(plugin)).report()).not.toThrow()
    const runtime = createBridgeRuntime(
      { ...ports({ api: fakeApi() }), tasks: () => { throw new Error('boom') }, locale: () => { throw new Error('boom') } },
      '0.1.0',
    )
    expect((runtime.provider.toolAvailability as () => unknown)()).toEqual({ version: 1, unavailable: [] })
  })
  it('reads apiV1 once per probe', () => {
    let reads = 0
    const plugin = tasksPlugin({})
    Object.defineProperty(plugin, 'apiV1', { get: () => (reads++, api) })
    wired(registry(plugin)).report()
    expect(reads).toBe(1)
  })
  it('the descriptor is identical in every state', async () => {
    const states = [
      registry(undefined, false),
      registry(undefined, true),
      registry(tasksPlugin({})),
      registry(tasksPlugin({ apiV1: {} })),
      registry(tasksPlugin({ apiV1: api })),
    ]
    for (const app of states) expect(JSON.stringify(await wired(app).describe())).toBe(JSON.stringify(buildDescriptor('0.1.0', true)))
  })
  it('the call path refuses exactly when the report lists the tool', async () => {
    const states = [
      registry(undefined, false),
      registry(undefined, true),
      registry(tasksPlugin({})),
      registry(tasksPlugin({ apiV1: {} })),
      registry(tasksPlugin({ apiV1: api })),
    ]
    for (const app of states) {
      const w = wired(app)
      const listed = w.report().unavailable.length === 1
      const code = errorOf(await w.call())?.code
      const refused = code === 'TASKS_DISABLED' || code === 'TASKS_NOT_READY' || code === 'TASKS_API_UNAVAILABLE'
      expect(refused).toBe(listed)
    }
  })
})
