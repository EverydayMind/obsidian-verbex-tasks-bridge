import { describe, expect, it } from 'vitest'
import { TOOL_MAX_RESULT_CHARS, buildDescriptor } from '../src/provider/descriptor'
import { createBridgeRuntime, normalizeNotePath } from '../src/provider/provider'
import { errorOf, evidenceOf, fakeApi, ports, texts } from './fakeTasks'

const PATH = 'Projects/Plan.md'
const LINE = '- [ ] Write report 📅 2026-12-01'
const RECURRING = '- [ ] Pay rent 🔁 every month 📅 2026-12-01'
const NOTE = ['# Plan', '', LINE, `  ${RECURRING}`, '- [x] Done already ✅ 2026-11-01', 'plain text'].join('\n')

function setup(options: Parameters<typeof ports>[0] = {}) {
  const runtime = createBridgeRuntime(ports({ notes: { [PATH]: NOTE }, ...options }), '0.1.0')
  const call = (name: string, args: unknown, ctx?: { signal?: AbortSignal }) =>
    (runtime.provider.callTool as (n: string, a: unknown, c?: unknown) => Promise<any>)(name, args, ctx)
  const describe = () => (runtime.provider.describe as () => Promise<any>)()
  return { runtime, call, describe }
}

describe('describe()', () => {
  it('without a host advertisement: provider present, no tools, no new _meta keys, no host members', async () => {
    const { describe: d, runtime } = setup({ host: false })
    const descriptor = await d()
    expect(descriptor.provider).toMatchObject({ id: 'verbex-tasks-bridge', name: 'Verbex Tasks Bridge', version: '0.1.0' })
    expect(descriptor.tools).toEqual([])
    expect(JSON.stringify(descriptor)).not.toContain('codeBlockLanguages')
    expect(Object.keys(runtime.provider)).not.toContain('describeAssets')
    expect(Object.keys(runtime.provider)).not.toContain('readAsset')
  })
  it('with it: one pure tool with the agreed _meta', async () => {
    const descriptor = await setup().describe()
    expect(descriptor.tools.map((tool: any) => tool.name)).toEqual(['toggle_done'])
    const tool = descriptor.tools[0]
    expect(tool._meta).toEqual({
      'dev.agentinterop/effect': 'pure',
      'dev.agentinterop/group': 'core',
      'dev.agentinterop/keywords': ['할 일', '작업 완료', 'task', 'todo', 'to-do', 'action item', 'mark done', 'check off'],
      'dev.agentinterop/maxResultChars': TOOL_MAX_RESULT_CHARS,
      'dev.agentinterop/codeBlockLanguages': ['tasks'],
    })
    expect(tool.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ['line', 'path'],
      properties: { line: { minLength: 1, maxLength: 2000 }, path: { minLength: 1, maxLength: 512 } },
    })
    expect(tool.description.length).toBeLessThanOrEqual(1024)
    expect(tool.description).toMatch(/does not change any file/)
    expect(tool.description).toMatch(/does not list or query tasks/)
    expect(tool.description).toMatch(/Dataview TASK/)
    expect(TOOL_MAX_RESULT_CHARS).toBeLessThanOrEqual(40_000)
  })
  it('does not depend on Tasks: identical descriptor with Tasks missing, without an API or ready', async () => {
    const api = fakeApi()
    const outputs = await Promise.all(
      [{ state: 'missing' }, { state: 'api_unavailable', missing: ['apiV1'] }, { state: 'ready', api }].map((tasks) => setup({ tasks: tasks as never }).describe()),
    )
    expect(JSON.stringify(outputs[0])).toBe(JSON.stringify(outputs[1]))
    expect(JSON.stringify(outputs[0])).toBe(JSON.stringify(outputs[2]))
    expect(JSON.stringify(outputs[0])).toBe(JSON.stringify(buildDescriptor('0.1.0', true)))
  })
  it('re-checks the host at every describe(), also for the host-only members', async () => {
    let host = false
    const { describe: d, runtime } = setup({ hostSupported: () => host })
    expect((await d()).tools).toEqual([])
    expect(Object.keys(runtime.provider)).not.toContain('describeAssets')
    host = true
    expect((await d()).tools).toHaveLength(1)
    expect(Object.getOwnPropertyDescriptor(runtime.provider, 'describeAssets')).toMatchObject({ enumerable: true })
    expect('value' in Object.getOwnPropertyDescriptor(runtime.provider, 'readAsset')!).toBe(true)
    host = false
    expect((await d()).tools).toEqual([])
    expect(Object.keys(runtime.provider)).not.toContain('readAsset')
  })
})

describe('callTool: setup errors', () => {
  it('UNKNOWN_TOOL, HOST_UNSUPPORTED, CANCELLED, DISPOSED', async () => {
    const api = fakeApi()
    const { call, runtime } = setup({ api })
    expect(errorOf(await call('nope', {}))).toEqual({ code: 'UNKNOWN_TOOL', retryable: false })
    const controller = new AbortController()
    controller.abort()
    expect(errorOf(await call('toggle_done', { line: LINE, path: PATH }, { signal: controller.signal }))?.code).toBe('CANCELLED')
    expect(errorOf(await setup({ api, host: false }).call('toggle_done', { line: LINE, path: PATH }))?.code).toBe('HOST_UNSUPPORTED')
    expect(api.calls).toEqual([])
    await (runtime.provider.dispose as () => Promise<void>)()
    expect(errorOf(await call('toggle_done', { line: LINE, path: PATH }))?.code).toBe('DISPOSED')
  })
  it('Tasks missing / disabled: TASKS_DISABLED, not retryable', async () => {
    const result = await setup({ tasks: { state: 'missing' } }).call('toggle_done', { line: LINE, path: PATH })
    expect(result.isError).toBe(true)
    expect(errorOf(result)).toEqual({ code: 'TASKS_DISABLED', retryable: false })
    expect(texts(result)).toBe('Tasks is not enabled; turn it on in Settings → Community plugins.')
  })
  it('API or method missing: TASKS_API_UNAVAILABLE names the installed version', async () => {
    const result = await setup({ tasks: { state: 'api_unavailable', version: '7.0.0', missing: ['apiV1'] } }).call('toggle_done', { line: LINE, path: PATH })
    expect(errorOf(result)).toEqual({ code: 'TASKS_API_UNAVAILABLE', retryable: false })
    expect(texts(result)).toContain('7.0.0')
    expect(texts(result)).toContain('apiV1')
  })
  it('a thrown error, a rejected promise and a non-text return: TASKS_FAILED', async () => {
    const thrown = fakeApi(() => {
      throw new Error('boom')
    })
    const result = await setup({ api: thrown }).call('toggle_done', { line: LINE, path: PATH })
    expect(errorOf(result)).toEqual({ code: 'TASKS_FAILED', retryable: false })
    expect(texts(result)).toContain('boom')
    expect(errorOf(await setup({ api: fakeApi(() => Promise.reject(new Error('late'))) }).call('toggle_done', { line: LINE, path: PATH }))?.code).toBe('TASKS_FAILED')
    for (const bad of [undefined, 3, '', '  ', { text: 'x' }])
      expect(errorOf(await setup({ api: fakeApi(() => bad) }).call('toggle_done', { line: LINE, path: PATH }))?.code).toBe('TASKS_FAILED')
  })
})

describe('callTool: argument validation (the Tasks API is never called)', () => {
  const bad = async (args: unknown, pattern: RegExp, notes?: Record<string, string>) => {
    const api = fakeApi()
    const result = await setup({ api, ...(notes ? { notes } : {}) }).call('toggle_done', args)
    expect(errorOf(result)).toEqual({ code: 'INVALID_ARGUMENT', retryable: false })
    expect(texts(result)).toMatch(pattern)
    expect(api.calls).toEqual([])
  }
  it('rejects non-objects, unknown and missing arguments', async () => {
    await bad(null, /must be an object/)
    await bad([], /must be an object/)
    await bad({ line: LINE, path: PATH, extra: 1 }, /Unknown argument "extra"/)
    await bad({ line: LINE }, /Missing argument "path"/)
    await bad({ path: PATH }, /Missing argument "line"/)
  })
  it('rejects a line that is not exactly one task line', async () => {
    await bad({ line: 'plain text', path: PATH }, /not a task line/)
    await bad({ line: '- not a checkbox', path: PATH }, /not a task line/)
    await bad({ line: '- [ ]no space', path: PATH }, /not a task line/)
    await bad({ line: `${LINE}\n${RECURRING}`, path: PATH }, /one task line/)
    await bad({ line: `${LINE}\r\n- [ ] b`, path: PATH }, /one task line/)
    await bad({ line: '   ', path: PATH }, /task line text/)
    await bad({ line: 3, path: PATH }, /task line text/)
    await bad({ line: `- [ ] ${'a'.repeat(2000)}`, path: PATH }, /limit is 2000/)
  })
  it('rejects a path that is not an existing Markdown note', async () => {
    await bad({ line: LINE, path: 'Projects/Plan.txt' }, /\.md\) note/)
    await bad({ line: LINE, path: '../Plan.md' }, /\.md\) note/)
    await bad({ line: LINE, path: 7 }, /\.md\) note/)
    await bad({ line: LINE, path: 'x'.repeat(520) + '.md' }, /\.md\) note/)
    await bad({ line: LINE, path: 'Missing.md' }, /not an existing Markdown note/)
  })
  it('rejects a line that is not in the note with an actionable message', async () => {
    await bad({ line: '- [ ] Something else', path: PATH }, /not in the note[\s\S]*read the note and copy the line exactly/)
    await bad({ line: '- [ ] Write report 📅 2026-12-02', path: PATH }, /not in the note/)
    // leading whitespace is part of the line
    await bad({ line: RECURRING, path: PATH }, /not in the note/)
  })
  it('normalizes path separators', () => {
    expect(normalizeNotePath('\\Projects\\Plan.md')).toBe('Projects/Plan.md')
    expect(normalizeNotePath('a//b.md')).toBeUndefined()
  })
})

describe('callTool: successful calls', () => {
  it('single result: returns the API text, says the note was not changed, evidencePaths = [path]', async () => {
    const api = fakeApi('- [x] Write report 📅 2026-12-01 ✅ 2026-11-26')
    const result = await setup({ api }).call('toggle_done', { line: LINE, path: PATH })
    expect(result.isError).toBeUndefined()
    expect(api.calls).toEqual([[LINE, PATH]])
    const text = texts(result)
    expect(text).toContain(`Original line:\n${LINE}`)
    expect(text).toContain('Returned line (1):\n- [x] Write report 📅 2026-12-01 ✅ 2026-11-26')
    expect(text).toContain('was NOT changed')
    expect(text).toContain('replace it with the returned line.')
    expect(evidenceOf(result)).toEqual([PATH])
    expect(errorOf(result)).toBeUndefined()
  })
  it('recurring result: two lines in order, with the leading-space original', async () => {
    const two = '  - [ ] Pay rent 🔁 every month 📅 2027-01-01\n  - [x] Pay rent 🔁 every month 📅 2026-12-01 ✅ 2026-11-26'
    const api = fakeApi(two)
    const original = `  ${RECURRING}`
    const result = await setup({ api }).call('toggle_done', { line: original, path: PATH })
    expect(api.calls).toEqual([[original, PATH]])
    const text = texts(result)
    expect(text).toContain('Returned lines (2, the recurring task adds its next occurrence):')
    expect(text).toContain(two)
    expect(text).toContain('in the order shown')
    expect(evidenceOf(result)).toEqual([PATH])
  })
  it('an async API result is awaited', async () => {
    const result = await setup({ api: fakeApi(async () => '- [x] A') }).call('toggle_done', { line: LINE, path: PATH })
    expect(texts(result)).toContain('- [x] A')
  })
  it('a CRLF note matches, and trailing whitespace on the line or in the note is ignored', async () => {
    const crlf = ['- [ ] A\t', LINE + '  ', RECURRING].join('\r\n')
    const api = fakeApi()
    const call = setup({ api, notes: { [PATH]: crlf } }).call
    expect((await call('toggle_done', { line: LINE, path: PATH })).isError).toBeUndefined()
    expect((await call('toggle_done', { line: `${LINE} \r\n`, path: PATH })).isError).toBeUndefined()
    expect((await call('toggle_done', { line: '- [ ] A', path: PATH })).isError).toBeUndefined()
    expect(api.calls.map((entry) => entry[0])).toEqual([LINE, LINE, '- [ ] A'])
  })
  it('accepts numbered, other-bullet, status-symbol and blockquote task lines', async () => {
    const lines = ['1. [ ] one', '* [/] two', '+ [-] three', '> - [ ] quoted', '> > - [x] nested']
    const api = fakeApi()
    const { call } = setup({ api, notes: { [PATH]: lines.join('\n') } })
    for (const line of lines) expect((await call('toggle_done', { line, path: PATH })).isError, line).toBeUndefined()
  })
  it('cuts oversized returned text', async () => {
    const result = await setup({ api: fakeApi('- [x] ' + 'b'.repeat(9000)) }).call('toggle_done', { line: LINE, path: PATH })
    expect(texts(result)).toContain('(cut)')
    expect(texts(result).length).toBeLessThanOrEqual(TOOL_MAX_RESULT_CHARS)
  })
  it('reads the Tasks state on every call, not at load', async () => {
    let state: any = { state: 'missing' }
    const runtime = createBridgeRuntime({ ...ports({ notes: { [PATH]: NOTE } }), tasks: () => state }, '0.1.0')
    const call = runtime.provider.callTool as (n: string, a: unknown) => Promise<any>
    expect(errorOf(await call('toggle_done', { line: LINE, path: PATH }))?.code).toBe('TASKS_DISABLED')
    state = { state: 'ready', api: fakeApi() }
    expect((await call('toggle_done', { line: LINE, path: PATH })).isError).toBeUndefined()
  })
})
