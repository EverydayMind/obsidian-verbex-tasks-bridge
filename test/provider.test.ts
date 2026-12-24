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
    expect(descriptor.tools.map((tool: any) => tool.name)).toEqual(['toggle_done', 'check_note_queries'])
    const tool = descriptor.tools[0]
    expect(tool._meta).toEqual({
      'dev.agentinterop/effect': 'pure',
      'dev.agentinterop/group': 'core',
      'dev.agentinterop/keywords': ['할 일', '작업 완료', '완료 처리', '완료 표시', '완료했', 'task', 'todo', 'to-do', 'action item', 'mark done', 'mark complete', 'mark as done', 'check off'],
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
    expect((await d()).tools).toHaveLength(2)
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
  it('collects domain errors and reports only an existing exact visible completion without reading or calling Tasks', async () => {
    const api = fakeApi()
    const reads: string[] = []
    const notes = { [PATH]: NOTE, '.hidden/Plan.md': NOTE }
    const runtime = createBridgeRuntime({ ...ports({ api, notes }), readNote: async (path) => { reads.push(path); return notes[PATH] } }, '0.1.0')
    const call = runtime.provider.callTool as (name: string, args: unknown) => Promise<any>
    const result = await call('toggle_done', { path: 'Projects/Plan', line: 'plain text' })
    expect(errorOf(result)).toEqual({ code: 'INVALID_ARGUMENT', retryable: false })
    expect(texts(result)).toContain('line is not a task line')
    expect(texts(result)).toContain('path must be the vault path')
    expect(texts(result)).toContain('"path": "Projects/Plan.md"')
    expect(evidenceOf(result)).toEqual([PATH])
    for (const path of ['Missing', '.hidden/Plan', '../Plan', 'Projects/Plan.txt']) {
      const rejected = await call('toggle_done', { path, line: 'plain text' })
      expect(texts(rejected)).toContain('line is not a task line')
      expect(texts(rejected)).toContain('path must be the vault path')
      expect(texts(rejected)).not.toContain('completed path')
      expect(evidenceOf(rejected)).toEqual([])
    }
    const missing = await call('toggle_done', { path: 'Missing.md', line: `${LINE}\nsecond` })
    expect(texts(missing)).toContain('one task line')
    expect(texts(missing)).toContain('not an existing Markdown note')
    expect(reads).toEqual([])
    expect(api.calls).toEqual([])
    const success = await call('toggle_done', { path: PATH, line: LINE })
    expect(success.isError).toBeUndefined()
    expect(texts(success)).toContain(`Original line:\n${LINE}`)
    expect(evidenceOf(success)).toEqual([PATH])
    expect(api.calls).toEqual([[LINE, PATH]])
  })
  it('keeps the longest candidate error within the old host result budget', async () => {
    const path = `${'"'.repeat(508)}.md`
    const result = await setup({ api: fakeApi(), notes: { [path]: NOTE } }).call('toggle_done', { path: path.slice(0, -3), line: 'plain text' })
    expect(evidenceOf(result)).toEqual([path])
    expect(texts(result).length).toBeLessThanOrEqual(1400)
    expect((texts(result) + (result.structuredContent === undefined ? '' : `\n${JSON.stringify(result.structuredContent)}`)).length).toBeLessThanOrEqual(TOOL_MAX_RESULT_CHARS)
  })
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
  it('ranks closest task line candidates (normalized spaces first, then edit distance), caps at 5, and includes evidencePaths', async () => {
    const readPaths: string[] = []
    const lines = [
      '# Tasks',
      'plain text line that is not a task',
      '- [ ] Pay rent 🔁 every month 📅 2026-12-99',
      '- [ ] Pay tent 🔁 every month 📅 2026-12-01',
      `  ${RECURRING}`,
      '- [ ] Completely unrelated alpha',
      '- [ ] Completely unrelated beta',
      '- [ ] Completely unrelated gamma',
      '- [ ] Pay rent 🔁 every month 📅 2026-12-02',
    ]
    const otherNote = '- [ ] Pay rent 🔁 every month 📅 2026-12-01'
    const runtime = createBridgeRuntime(
      {
        ...ports({ api: fakeApi(), notes: { [PATH]: lines.join('\n'), 'Other.md': otherNote } }),
        readNote: async (p) => {
          readPaths.push(p)
          return p === PATH ? lines.join('\n') : otherNote
        },
      },
      '0.1.0',
    )
    const call = runtime.provider.callTool as (n: string, a: unknown) => Promise<any>
    const result = await call('toggle_done', { line: RECURRING, path: PATH })
    expect(result.isError).toBe(true)
    expect(errorOf(result)).toEqual({ code: 'INVALID_ARGUMENT', retryable: false })
    expect(evidenceOf(result)).toEqual([PATH])
    expect(readPaths).toEqual([PATH])
    const text = texts(result)
    expect(text).toContain(`showing 5 of 7 task lines`)
    const candidateLines = text.split('\n').filter((entry) => entry.startsWith('- line '))
    expect(candidateLines).toHaveLength(5)
    // Normalized-whitespace exact match (line 5 with leading spaces) must be ranked first as a JSON string.
    expect(candidateLines[0]).toBe(`- line 5: ${JSON.stringify(`  ${RECURRING}`)}`)
    // Next closest by character edit distance: 1-char diffs (line 4 and line 9) before 2-char diff (line 3).
    expect(candidateLines[1]).toBe(`- line 4: ${JSON.stringify(lines[3])}`)
    expect(candidateLines[2]).toBe(`- line 9: ${JSON.stringify(lines[8])}`)
    expect(candidateLines[3]).toBe(`- line 3: ${JSON.stringify(lines[2])}`)
    // Includes retry call shape without telling the model which candidate to pick.
    expect(text).toContain(`Call toggle_done again with { "path": ${JSON.stringify(PATH)}, "line": <exact line string> }`)
  })
  it('handles 0 task line candidates and still attaches evidencePaths', async () => {
    const result = await setup({ api: fakeApi(), notes: { [PATH]: '# Notes\nJust plain prose\n- bullet without checkbox' } }).call(
      'toggle_done',
      { line: LINE, path: PATH },
    )
    expect(result.isError).toBe(true)
    expect(errorOf(result)).toEqual({ code: 'INVALID_ARGUMENT', retryable: false })
    expect(evidenceOf(result)).toEqual([PATH])
    expect(texts(result)).toContain('0 task lines')
  })
  it('omits candidate text when a task line exceeds 600 characters and caps candidate block at 3,000 characters', async () => {
    const exact600 = `- [ ] ${'a'.repeat(594)}`
    const over600 = `- [ ] ${'b'.repeat(595)}`
    expect(exact600.length).toBe(600)
    expect(over600.length).toBe(601)
    const noteWithLong = [exact600, over600].join('\n')
    const longResult = await setup({ api: fakeApi(), notes: { [PATH]: noteWithLong } }).call('toggle_done', {
      line: '- [ ] target',
      path: PATH,
    })
    expect(errorOf(longResult)).toEqual({ code: 'INVALID_ARGUMENT', retryable: false })
    expect(evidenceOf(longResult)).toEqual([PATH])
    const longText = texts(longResult)
    expect(longText).toContain(`- line 1: ${JSON.stringify(exact600)}`)
    expect(longText).toContain('- line 2: (601 characters; text omitted because it exceeds 600 characters)')
    expect(longText).not.toContain('b'.repeat(50))

    // Six 590-char lines: each fits <= 600, but 5 formatted entries exceed 3,000 chars total, so total stays <= 3,000.
    const sixLines = Array.from({ length: 6 }, (_, i) => `- [ ] ${i} ${'c'.repeat(582)}`)
    const capResult = await setup({ api: fakeApi(), notes: { [PATH]: sixLines.join('\n') } }).call('toggle_done', {
      line: '- [ ] 0 ' + 'c'.repeat(581),
      path: PATH,
    })
    expect(evidenceOf(capResult)).toEqual([PATH])
    const capCandidateLines = texts(capResult)
      .split('\n')
      .filter((entry) => entry.startsWith('- line '))
    expect(capCandidateLines.length).toBeLessThan(5)
    expect(capCandidateLines.length).toBeGreaterThan(0)
    expect(capCandidateLines.join('\n').length).toBeLessThanOrEqual(3000)
  })
  it('attaches evidencePaths only to results containing note content (never to TASKS_DISABLED or pre-read errors)', async () => {
    const disabled = await setup({ tasks: { state: 'missing' } }).call('toggle_done', { line: LINE, path: PATH })
    expect(errorOf(disabled)?.code).toBe('TASKS_DISABLED')
    expect(evidenceOf(disabled)).toEqual([])
    expect('dev.agentinterop/evidencePaths' in (disabled._meta ?? {})).toBe(false)

    const notReady = await setup({ tasks: { state: 'not_loaded' } }).call('toggle_done', { line: LINE, path: PATH })
    expect(errorOf(notReady)?.code).toBe('TASKS_NOT_READY')
    expect(evidenceOf(notReady)).toEqual([])

    const unavailable = await setup({ tasks: { state: 'api_unavailable', version: '7.0.0', missing: ['apiV1'] } }).call('toggle_done', {
      line: LINE,
      path: PATH,
    })
    expect(errorOf(unavailable)?.code).toBe('TASKS_API_UNAVAILABLE')
    expect(evidenceOf(unavailable)).toEqual([])

    const badArg = await setup({ api: fakeApi() }).call('toggle_done', { line: 'not a task', path: PATH })
    expect(errorOf(badArg)?.code).toBe('INVALID_ARGUMENT')
    expect(evidenceOf(badArg)).toEqual([])

    const missingNote = await setup({ api: fakeApi() }).call('toggle_done', { line: LINE, path: 'Missing.md' })
    expect(errorOf(missingNote)?.code).toBe('INVALID_ARGUMENT')
    expect(evidenceOf(missingNote)).toEqual([])

    const readFailed = await createBridgeRuntime(
      { ...ports({ api: fakeApi(), notes: { [PATH]: NOTE } }), readNote: async () => { throw new Error('io') } },
      '0.1.0',
    ).provider.callTool as (n: string, a: unknown) => Promise<any>
    const internalErr = await readFailed('toggle_done', { line: LINE, path: PATH })
    expect(errorOf(internalErr)?.code).toBe('INTERNAL')
    expect(evidenceOf(internalErr)).toEqual([])

    const candidateErr = await setup({ api: fakeApi() }).call('toggle_done', { line: '- [ ] Not present', path: PATH })
    expect(errorOf(candidateErr)?.code).toBe('INVALID_ARGUMENT')
    expect(evidenceOf(candidateErr)).toEqual([PATH])

    const success = await setup({ api: fakeApi() }).call('toggle_done', { line: LINE, path: PATH })
    expect(success.isError).toBeUndefined()
    expect(evidenceOf(success)).toEqual([PATH])
  })
  it('normalizes path separators', () => {
    expect(normalizeNotePath('\\Projects\\Plan.md')).toBe('Projects/Plan.md')
    expect(normalizeNotePath('a//b.md')).toBeUndefined()
  })
})

describe('callTool: successful calls', () => {
  it('single result: starts with not-changed fact, reports 1-based line number, checkbox transition, and preserves result shape', async () => {
    const api = fakeApi('- [x] Write report 📅 2026-12-01 ✅ 2026-11-26')
    const result = await setup({ api }).call('toggle_done', { line: LINE, path: PATH })
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toBeUndefined()
    expect(result.content).toHaveLength(1)
    expect(result.content[0].type).toBe('text')
    expect(Object.keys(result._meta ?? {})).toEqual(['dev.agentinterop/evidencePaths'])
    expect(api.calls).toEqual([[LINE, PATH]])
    const text = texts(result)
    expect(text.split('\n')[0]).toBe(`The note "${PATH}" was NOT changed (computation only).`)
    expect(text).toContain('Original line location: line 3.')
    expect(text).toContain('Checkbox transition: [ ] → [x].')
    expect(text).toContain('Tasks returned 1 line.')
    expect(text).toContain(`Original line:\n${LINE}`)
    expect(text).toContain('Returned line (1):\n- [x] Write report 📅 2026-12-01 ✅ 2026-11-26')
    expect(text).toContain('replace it with the returned line.')
    expect(evidenceOf(result)).toEqual([PATH])
    expect(errorOf(result)).toBeUndefined()
  })
  it('multi-line result: neutral line count fact (no recurring assumption), checkbox of every returned line, lines in order', async () => {
    const two = '  - [ ] Pay rent 🔁 every month 📅 2027-01-01\n  - [x] Pay rent 🔁 every month 📅 2026-12-01 ✅ 2026-11-26'
    const api = fakeApi(two)
    const original = `  ${RECURRING}`
    const result = await setup({ api }).call('toggle_done', { line: original, path: PATH })
    expect(api.calls).toEqual([[original, PATH]])
    const text = texts(result)
    expect(text.split('\n')[0]).toBe(`The note "${PATH}" was NOT changed (computation only).`)
    expect(text).toContain('Original line location: line 4.')
    expect(text).toContain('Checkboxes: original line [ ]; returned lines in order: 1) [ ], 2) [x].')
    expect(text).not.toContain('Checkbox transition')
    expect(text).toContain('Tasks returned 2 lines.')
    expect(text).toContain('Returned lines (2):\n' + two)
    expect(text).not.toContain('recurring task adds its next occurrence')
    expect(text).toContain('in the order shown')
    expect(evidenceOf(result)).toEqual([PATH])
  })
  it('reports checkbox transition when unchecking or changing custom status symbols', async () => {
    const doneLine = '- [x] Done already ✅ 2026-11-01'
    const unchecked = await setup({ api: fakeApi('- [ ] Done already') }).call('toggle_done', { line: doneLine, path: PATH })
    expect(texts(unchecked)).toContain('Checkbox transition: [x] → [ ].')

    const customNote = '* [/] In progress'
    const custom = await setup({ api: fakeApi('* [x] In progress'), notes: { [PATH]: customNote } }).call('toggle_done', {
      line: customNote,
      path: PATH,
    })
    expect(texts(custom)).toContain('Checkbox transition: [/] → [x].')
  })
  it('lists every 1-based line number when the same task line appears two or three times without choosing one', async () => {
    const twiceNote = ['# Plan', LINE, 'other', 'more', LINE].join('\n')
    const twice = await setup({ api: fakeApi(), notes: { [PATH]: twiceNote } }).call('toggle_done', { line: LINE, path: PATH })
    const twiceText = texts(twice)
    expect(twiceText.split('\n')[0]).toBe(`The note "${PATH}" was NOT changed (computation only).`)
    expect(twiceText).toContain('the same line appears 2 times (lines 2, 5)')
    expect(twiceText).not.toMatch(/choose line|pick line|recommend|first occurrence/i)

    const thriceNote = [LINE, 'a', 'b', LINE, 'c', 'd', LINE].join('\n')
    const thrice = await setup({ api: fakeApi(), notes: { [PATH]: thriceNote } }).call('toggle_done', { line: LINE, path: PATH })
    const thriceText = texts(thrice)
    expect(thriceText).toContain('the same line appears 3 times (lines 1, 4, 7)')
    expect(thriceText).not.toMatch(/choose line|pick line|recommend|first occurrence/i)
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
  it('never cuts a returned line over 4,000 chars when the full result fits within 8,000 chars', async () => {
    const longReturned = '- [x] ' + 'b'.repeat(4500)
    const result = await setup({ api: fakeApi(longReturned) }).call('toggle_done', { line: LINE, path: PATH })
    expect(result.isError).toBeUndefined()
    const text = texts(result)
    expect(text).not.toContain('(cut)')
    expect(text).toContain(longReturned)
    expect(text.length).toBeLessThanOrEqual(TOOL_MAX_RESULT_CHARS)
  })
  it('enforces the exact 8,000 / 8,001 total serialized result boundary without cutting', async () => {
    const probe = await setup({ api: fakeApi('- [x] X') }).call('toggle_done', { line: LINE, path: PATH })
    const overhead = texts(probe).length - '- [x] X'.length
    const exactReturned = '- [x] ' + 'b'.repeat(TOOL_MAX_RESULT_CHARS - overhead - '- [x] '.length)
    const atLimit = await setup({ api: fakeApi(exactReturned) }).call('toggle_done', { line: LINE, path: PATH })
    expect(atLimit.isError).toBeUndefined()
    expect(texts(atLimit).length).toBe(TOOL_MAX_RESULT_CHARS)
    expect(texts(atLimit)).toContain(exactReturned)
    expect(texts(atLimit)).not.toContain('(cut)')
    expect(evidenceOf(atLimit)).toEqual([PATH])

    const overReturned = exactReturned + 'b'
    const overLimit = await setup({ api: fakeApi(overReturned) }).call('toggle_done', { line: LINE, path: PATH })
    expect(overLimit.isError).toBe(true)
    expect(errorOf(overLimit)).toEqual({ code: 'TASKS_FAILED', retryable: false })
    expect(evidenceOf(overLimit)).toEqual([])
    const errText = texts(overLimit)
    expect(errText.startsWith(`Not applied: the note "${PATH}" was NOT changed.`)).toBe(true)
    expect(errText).toContain(`${TOOL_MAX_RESULT_CHARS + 1} characters`)
    expect(errText).toContain(`1 line (${overReturned.length} characters)`)
    expect(errText).toContain('Shorten the task line')
    expect(errText).not.toContain('(cut)')
    expect(errText).not.toContain('file edit tool')
    expect(errText).not.toContain('replace it with')
  })
  it('rejects with TASKS_FAILED when individual lines are short but combined result exceeds 8,000 chars', async () => {
    const shortOriginal = '- [ ] ' + 'o'.repeat(1900)
    const eachReturned = '- [x] ' + 'r'.repeat(1900)
    const fourReturned = [eachReturned, eachReturned, eachReturned, eachReturned].join('\n')
    const result = await setup({ api: fakeApi(fourReturned), notes: { [PATH]: shortOriginal } }).call('toggle_done', {
      line: shortOriginal,
      path: PATH,
    })
    expect(result.isError).toBe(true)
    expect(errorOf(result)).toEqual({ code: 'TASKS_FAILED', retryable: false })
    expect(evidenceOf(result)).toEqual([])
    const errText = texts(result)
    expect(errText.startsWith(`Not applied: the note "${PATH}" was NOT changed.`)).toBe(true)
    expect(errText).toContain(`4 lines (${fourReturned.length} characters)`)
    expect(errText).toContain('check it off directly in the note')
    expect(errText).not.toContain('(cut)')
    expect(errText).not.toContain('replace it with')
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
