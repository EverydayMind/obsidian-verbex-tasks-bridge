import { describe, expect, it } from 'vitest'
import { buildDescriptor } from '../src/provider/descriptor'
import { createBridgeRuntime } from '../src/provider/provider'
import { fakeApi, ports, texts } from './fakeTasks'

const path = 'Dashboard.md'
function setup(note: string, query?: (source: string, path?: string) => unknown, dataview = false) {
  const api = { ...fakeApi(), ...(query ? { queryTasks: query } : {}) }
  const runtime = createBridgeRuntime({ ...ports({ api, notes: { [path]: note } }), dataviewEnabled: () => dataview }, '1')
  const call = (args: unknown = { path }) => (runtime.provider.callTool as (name: string, args: unknown) => Promise<import('../src/provider/protocol').ToolResult>)('check_note_queries', args)
  const availability = () => (runtime.provider.toolAvailability as () => { unavailable: Array<{ name: string }> })()
  return { call, availability }
}
const fence = (query: string) => `\`\`\`tasks\n${query}\n\`\`\``

describe('check_note_queries', () => {
  it('counts tasks and notes without exposing their text or paths, and passes the note path', async () => {
    const calls: unknown[] = []
    const { call } = setup(fence('not done'), (q, p) => { calls.push([q, p]); return [{ path: 'Secret/Other.md', description: 'private task' }, { path: 'Secret/Other.md' }, { path: 'Third.md' }] })
    const result = await call()
    expect(calls).toEqual([['not done', path]])
    expect(result.structuredContent).toEqual({ path, blocks: [{ line: 1, ok: true, tasks: 3, notes: 2 }], omitted: 0 })
    expect(texts(result)).toContain('finds 3 tasks in 2 notes')
    expect(JSON.stringify(result)).not.toMatch(/private task|Secret\/Other|Third\.md/)
  })
  it('reports zero, unknown groups, and multiple blocks independently', async () => {
    const { call } = setup(`${fence('not done')}\n${fence('group by owner')}`, (q) => {
      if (q.includes('owner')) throw new Error('do not understand query\nProblem line: "group by owner"')
      return []
    }, true)
    const result = await call()
    expect(result.structuredContent).toMatchObject({ blocks: [{ line: 1, ok: true, tasks: 0, notes: 0 }, { line: 4, ok: false }] })
    expect(texts(result)).toContain('shows no task now')
    expect(texts(result)).toContain('group by owner')
    expect(texts(result)).toContain('backlink, cancelled')
    expect(texts(result)).toContain('GROUP BY outlinks[0]')
    expect(texts(result)).toContain('note is saved as it is')
  })
  it('quotes the problem line whole, folder names included', async () => {
    const { call } = setup(fence('path include Projects/2026'), () => { throw new Error('do not understand query\nProblem line: "path include Projects/2026"') })
    expect(texts(await call())).toContain('Problem line: "path include Projects/2026"')
  })
  it('explains JavaScript is off without recommending activation', async () => {
    const { call } = setup(fence('group by function task.foo'), () => { throw new Error('JavaScript is now disabled in Tasks queries by default.\nDisabled') })
    expect(texts(await call())).toContain('only the user can turn it on')
  })
  it('skips nested and callout fences, recognizes tildes, and limits blocks', async () => {
    const note = ['````text', fence('nested'), '````', '> ```tasks', '> not done', '> ```', '  ~~~tasks', 'ok', '  ~~~', ...Array.from({ length: 21 }, () => fence('ok'))].join('\n')
    const result = await setup(note, () => []).call()
    expect(result.structuredContent).toMatchObject({ omitted: 2 })
    expect((result.structuredContent?.blocks as unknown[])).toHaveLength(20)
    expect(texts(result)).toContain('Callout-quoted')
  })
  it('hides only the missing query API and rejects calls', async () => {
    const { call, availability } = setup(fence('not done'))
    expect(availability().unavailable.map((item) => item.name)).toEqual(['check_note_queries'])
    expect((await call()).isError).toBe(true)
  })
  it('validates paths and closed arguments', async () => {
    const { call } = setup('', () => [])
    expect((await call({ path: 'missing.md' })).isError).toBe(true)
    expect((await call({ path: 'a.txt' })).isError).toBe(true)
    expect((await call({ path, extra: true })).isError).toBe(true)
  })
  it('emits saved-note triggers only when advertised and only on this tool', () => {
    const no = buildDescriptor('1', true, false).tools as Array<{ _meta: Record<string, unknown> }>
    const yes = buildDescriptor('1', true, true).tools as Array<{ _meta: Record<string, unknown> }>
    expect(no[1]._meta['dev.agentinterop/savedNoteTriggers']).toBeUndefined()
    expect(yes[0]._meta['dev.agentinterop/savedNoteTriggers']).toBeUndefined()
    expect(yes[1]._meta['dev.agentinterop/savedNoteTriggers']).toEqual(['```tasks'])
  })
})
