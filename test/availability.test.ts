import { describe, expect, it } from 'vitest'
import { buildDescriptor } from '../src/provider/descriptor'
import { createBridgeRuntime } from '../src/provider/provider'
import { tasksStatus } from '../src/provider/hostSupport'
import { errorOf, evidenceOf, fakeApi, ports } from './fakeTasks'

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
  const report = () => { const result = (runtime.provider.toolAvailability as () => any)(); return { ...result, unavailable: result.unavailable.filter((item: { name: string }) => item.name === 'toggle_done') } }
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
  it('throwing apiV1 or member getter reports api_unavailable, not turned off', async () => {
    const throwingApi = tasksPlugin({})
    Object.defineProperty(throwingApi, 'apiV1', {
      get: () => {
        throw new Error('getter boom')
      },
    })
    expect(only(wired(registry(throwingApi), 'ko').report())).toBe('이 Tasks 판(9.0.0)에는 완료 표시 API(apiV1)가 없습니다')
    expect(only(wired(registry(throwingApi), 'en').report())).toBe('This Tasks version (9.0.0) has no check-off API (apiV1)')
    expect(errorOf(await wired(registry(throwingApi), 'en').call())).toEqual({ code: 'TASKS_API_UNAVAILABLE', retryable: false })

    const throwingMember = {}
    Object.defineProperty(throwingMember, 'executeToggleTaskDoneCommand', {
      get: () => {
        throw new Error('member boom')
      },
    })
    const memberApp = registry(tasksPlugin({ apiV1: throwingMember }))
    expect(only(wired(memberApp, 'en').report())).toContain('apiV1.executeToggleTaskDoneCommand')
    expect(errorOf(await wired(memberApp, 'en').call())).toEqual({ code: 'TASKS_API_UNAVAILABLE', retryable: false })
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
  it('toggling Tasks on, off, and throwing getter keeps describe() fixed while toolAvailability() tracks live state', async () => {
    const enabledSet = new Set<string>(['obsidian-tasks-plugin'])
    const pluginMap: Record<string, unknown> = { 'obsidian-tasks-plugin': tasksPlugin({ apiV1: api }) }
    const app = { plugins: { plugins: pluginMap, enabledPlugins: enabledSet } }
    const w = wired(app, 'en')
    const baseline = JSON.stringify(await w.describe())

    expect(w.report()).toEqual({ version: 1, unavailable: [] })

    enabledSet.delete('obsidian-tasks-plugin')
    expect(JSON.stringify(await w.describe())).toBe(baseline)
    expect(w.report()).toEqual({ version: 1, unavailable: [{ name: 'toggle_done', reason: 'Tasks is turned off' }] })

    enabledSet.add('obsidian-tasks-plugin')
    const throwing = tasksPlugin({})
    Object.defineProperty(throwing, 'apiV1', {
      get: () => {
        throw new Error('boom')
      },
    })
    pluginMap['obsidian-tasks-plugin'] = throwing
    expect(JSON.stringify(await w.describe())).toBe(baseline)
    expect(w.report()).toEqual({
      version: 1,
      unavailable: [{ name: 'toggle_done', reason: 'This Tasks version (9.0.0) has no check-off API (apiV1)' }],
    })

    pluginMap['obsidian-tasks-plugin'] = tasksPlugin({ apiV1: api })
    expect(JSON.stringify(await w.describe())).toBe(baseline)
    expect(w.report()).toEqual({ version: 1, unavailable: [] })
  })
  it('race: disabling Tasks during readNote or async execution returns TASKS_DISABLED, not TASKS_FAILED', async () => {
    const enabledSet = new Set<string>(['obsidian-tasks-plugin'])
    const spyApi = fakeApi()
    const pluginMap: Record<string, unknown> = { 'obsidian-tasks-plugin': tasksPlugin({ apiV1: spyApi }) }
    const app = { plugins: { plugins: pluginMap, enabledPlugins: enabledSet } }

    const runtimeDuringRead = createBridgeRuntime(
      {
        hostSupported: () => true,
        tasks: () => tasksStatus(app),
        locale: () => 'en',
        noteExists: () => true,
        readNote: async () => {
          enabledSet.delete('obsidian-tasks-plugin')
          return LINE
        },
      },
      '0.1.0',
    )
    const callDuringRead = (runtimeDuringRead.provider.callTool as (n: string, a: unknown) => Promise<any>)
    const readRaceResult = await callDuringRead('toggle_done', { line: LINE, path: PATH })
    expect(errorOf(readRaceResult)).toEqual({ code: 'TASKS_DISABLED', retryable: false })
    expect(evidenceOf(readRaceResult)).toEqual([])
    expect(spyApi.calls).toEqual([])

    enabledSet.add('obsidian-tasks-plugin')
    const throwingDuringExec = fakeApi(() => {
      enabledSet.delete('obsidian-tasks-plugin')
      return Promise.reject(new Error('plugin unloaded'))
    })
    pluginMap['obsidian-tasks-plugin'] = tasksPlugin({ apiV1: throwingDuringExec })
    const runtimeDuringExec = createBridgeRuntime(
      {
        hostSupported: () => true,
        tasks: () => tasksStatus(app),
        locale: () => 'en',
        noteExists: () => true,
        readNote: async () => LINE,
      },
      '0.1.0',
    )
    const execRaceResult = await (runtimeDuringExec.provider.callTool as (n: string, a: unknown) => Promise<any>)('toggle_done', {
      line: LINE,
      path: PATH,
    })
    expect(errorOf(execRaceResult)).toEqual({ code: 'TASKS_DISABLED', retryable: false })
    expect(evidenceOf(execRaceResult)).toEqual([])

    enabledSet.add('obsidian-tasks-plugin')
    const runtimeGetterRace = createBridgeRuntime(
      {
        hostSupported: () => true,
        tasks: () => tasksStatus(app),
        locale: () => 'en',
        noteExists: () => true,
        readNote: async () => {
          const broken = tasksPlugin({})
          Object.defineProperty(broken, 'apiV1', {
            get: () => {
              throw new Error('broken mid-call')
            },
          })
          pluginMap['obsidian-tasks-plugin'] = broken
          return LINE
        },
      },
      '0.1.0',
    )
    pluginMap['obsidian-tasks-plugin'] = tasksPlugin({ apiV1: spyApi })
    const getterRaceResult = await (runtimeGetterRace.provider.callTool as (n: string, a: unknown) => Promise<any>)('toggle_done', {
      line: LINE,
      path: PATH,
    })
    expect(errorOf(getterRaceResult)).toEqual({ code: 'TASKS_API_UNAVAILABLE', retryable: false })
    expect(evidenceOf(getterRaceResult)).toEqual([])
  })
})
