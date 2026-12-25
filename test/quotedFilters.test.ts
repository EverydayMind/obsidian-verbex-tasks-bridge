import { describe, expect, it } from 'vitest'
import { createBridgeRuntime } from '../src/provider/provider'
import { withoutDeadQuotes } from '../src/provider/quotedFilters'
import { fakeApi, ports, texts } from './fakeTasks'

const path = 'Dashboard.md'
const TASKS = [
  { path: '20 Meetings/A.md', description: 'send the draft' },
  { path: '20 Meetings/A.md', description: 'say "hello" first' },
  { path: '20 Meetings/B.md', description: 'book the room' },
  { path: 'Archive/Old.md', description: 'old work' },
]
/** Text filters as Tasks reads them: everything after the verb is the text to find, marks included. */
const holds = (task: Record<string, string>, line: string): boolean => {
  const bool = /^\((.+)\) (AND|OR) \((.+)\)$/.exec(line)
  if (bool) return bool[2] === 'OR' ? holds(task, bool[1]) || holds(task, bool[3]) : holds(task, bool[1]) && holds(task, bool[3])
  const filter = /^(path|description) (includes|does not include) (.+)$/.exec(line)
  if (!filter) throw new Error(`do not understand query\nProblem line: "${line}"`)
  return task[filter[1]].includes(filter[3]) === (filter[2] === 'includes')
}
const engine = (query: string) => {
  const lines = query.split('\n').filter((line) => line.trim() && !line.startsWith('#') && line !== 'not done')
  return TASKS.filter((task) => lines.every((line) => holds(task, line)))
}
const fence = (query: string) => `\`\`\`tasks\n${query}\n\`\`\``
const check = async (note: string, query: (source: string) => unknown = engine) => {
  const api = { ...fakeApi(), queryTasks: query }
  const runtime = createBridgeRuntime(ports({ api, notes: { [path]: note } }), '1')
  return (runtime.provider.callTool as (name: string, args: unknown) => Promise<import('../src/provider/protocol').ToolResult>)('check_note_queries', { path })
}

describe('quotation marks around a filter value', () => {
  it('says why the block is empty, how many tasks it finds without them, and the corrected line', async () => {
    const result = await check(fence('not done\npath includes "20 Meetings"'))
    expect(texts(result)).toContain([
      'Checked 1 blocks; 1 with a problem.',
      'Line 1: shows no task. Tasks searches for the quotation marks too, and no task has them. Without them the block finds 3 tasks in 2 notes.',
      'Now: path includes "20 Meetings"',
      'Write: path includes 20 Meetings',
    ].join('\n'))
    expect(texts(result)).not.toContain('OK')
    expect(result.structuredContent).toEqual({ path, blocks: [{ line: 1, ok: false, tasks: 0, notes: 0 }], omitted: 0 })
  })
  it('says that a "does not include" line leaves nothing out', async () => {
    const text = texts(await check(fence('path does not include "Archive"')))
    expect(text).toContain('Line 1: finds 4 tasks in 3 notes. Tasks searches for the quotation marks too, and no task has them. Without them the block finds 3 tasks in 2 notes.\nNow: path does not include "Archive"\nWrite: path does not include Archive\n')
  })
  it('gives every corrected line of a block, those in a combination too, and leaves comments out', async () => {
    const text = texts(await check(fence('# path includes "x"\n(path includes "20 Meetings") OR (path includes \'Archive\')\ndescription includes “the”')))
    expect(text).toContain('Without them the block finds 2 tasks in 2 notes.\nNow: (path includes "20 Meetings") OR (path includes \'Archive\')\nWrite: (path includes 20 Meetings) OR (path includes Archive)\nNow: description includes “the”\nWrite: description includes the\n')
  })
  it('leaves marks alone that a task really has', async () => {
    const text = texts(await check(fence('description includes "hello"')))
    expect(text).toContain('Checked 1 blocks; 0 show an error.\nLine 1: OK — finds 1 tasks in 1 notes')
    expect(withoutDeadQuotes('description includes "hello"', () => 1)).toBeNull()
  })
  it('stays silent when the block is empty without them as well', async () => {
    const text = texts(await check(fence('path includes "Nowhere"')))
    expect(text).toContain('Checked 1 blocks; 0 show an error.\nLine 1: OK — the block shows no task now')
  })
  it('counts such a block together with a block that shows an error', async () => {
    const text = texts(await check(`${fence('path includes "20 Meetings"')}\n${fence('group by owner')}`))
    expect(text).toContain('Checked 2 blocks; 2 with a problem.')
    expect(text).toContain('Problem line: "group by owner"')
    expect(text).toContain('The note is saved as it is and those blocks show the error until they are corrected.')
  })
  it('keeps the plain answer when a further query fails', async () => {
    let calls = 0
    const text = texts(await check(fence('path includes "20 Meetings"'), (query) => { if (calls++ > 0) throw new Error('busy'); return engine(query) }))
    expect(text).toContain('Line 1: OK — the block shows no task now')
  })
  it('stays under the result limit with twenty such blocks', async () => {
    const result = await check(Array.from({ length: 20 }, () => fence(`path includes "20 Meetings"\ndescription does not include "${'z'.repeat(300)}"`)).join('\n'))
    expect(result.isError).toBeUndefined()
    expect(texts(result)).toContain('Checked 20 blocks; 20 with a problem.')
    expect(texts(result).match(/searches for the quotation marks too/g)).toHaveLength(1)
    expect(texts(result).match(/Without the quotation marks the block finds 3 tasks in 2 notes\./g)).toHaveLength(19)
  })
  it('stays under the limit when twenty blocks each fill their share', async () => {
    const query = `path includes "20 Meetings"\npath does not include "${'z'.repeat(30)}"`
    const result = await check(Array.from({ length: 20 }, () => fence(query)).join('\n'))
    expect(result.isError).toBeUndefined()
    expect(texts(result).match(/^Write: /gm)).toHaveLength(40)
    expect(JSON.stringify(result.content).length + JSON.stringify(result.structuredContent).length).toBeLessThan(8000)
  })
  it('looks for the marks among the same tasks as the block', async () => {
    // The global query of the settings holds the search to one folder; the block sets it aside.
    const global = (query: string) => {
      const all = engine(query.replace(/^ignore global query\n/, ''))
      return query.startsWith('ignore global query') ? all : all.filter((task) => task.path.startsWith('Archive/'))
    }
    const text = texts(await check(fence('ignore global query\ndescription includes "hello"'), global))
    expect(text).toContain('Line 1: OK — finds 1 tasks in 1 notes')
  })
  it('leaves a value alone that would join its line with the next one', () => {
    expect(withoutDeadQuotes('description includes "x\\"\nnot done', () => 0)).toBeNull()
  })
  it('passes over a long line without marks at once', () => {
    const asked: string[] = []
    const started = Date.now()
    expect(withoutDeadQuotes(`description includes ${'A'.repeat(200_000)}`, (filter) => asked.push(filter))).toBeNull()
    expect(asked).toEqual([])
    expect(Date.now() - started).toBeLessThan(500)
  })
  it('does not take the marks around a whole filter for marks around its value', () => {
    expect(withoutDeadQuotes('"path includes 20 Meetings" OR "path includes Archive"', () => 0)).toBeNull()
    expect(withoutDeadQuotes('path includes 20 Meetings\nsort by due', () => 0)).toBeNull()
    expect(withoutDeadQuotes('path includes "20 Meetings" and more', () => 0)).toBeNull()
  })
})
