import { buildToolAvailability } from './availability'
import { describeAgentAssets, readAgentAsset } from './agentSkills'
import { MAX_LINE_CHARS, MAX_PATH_CHARS, TOOL_MAX_RESULT_CHARS, buildDescriptor } from './descriptor'
import { withoutDeadQuotes } from './quotedFilters'
import type { TasksStatus } from './hostSupport'
import {
  InvocationContext,
  JsonObject,
  META_ERROR,
  META_EVIDENCE_PATHS,
  TOOL_NAMES,
  ToolResult,
} from './protocol'

export type BridgePorts = {
  /** True while a host advertising host-capabilities-v1 is loaded. Read on every call. */
  hostSupported(): boolean
  savedNoteHintSupported?(): boolean
  dataviewEnabled?(): boolean
  tasks(): TasksStatus
  /** Obsidian UI language, for the people-facing reasons of toolAvailability(). */
  locale(): 'ko' | 'en'
  noteExists(path: string): boolean
  readNote(path: string): Promise<string>
}

export type BridgeRuntime = {
  provider: Record<string, unknown>
  /** Adds or removes the host-only members to match the host advertisement. Idempotent. */
  syncHostMembers(): boolean
  dispose(): void
}

export const ERROR_CODES = [
  'UNKNOWN_TOOL',
  'INVALID_ARGUMENT',
  'DISPOSED',
  'CANCELLED',
  'INTERNAL',
  'HOST_UNSUPPORTED',
  'TASKS_DISABLED',
  'TASKS_NOT_READY',
  'TASKS_API_UNAVAILABLE',
  'TASKS_FAILED',
] as const

const MAX_CANDIDATES = 5
const MAX_CANDIDATE_LINE_CHARS = 600
const MAX_CANDIDATE_TOTAL_CHARS = 3000
const MAX_EDIT_DISTANCE_CELLS = 2_000_000

function errorResult(code: string, message: string, retryable = false, extraMeta?: JsonObject): ToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    _meta: { ...extraMeta, [META_ERROR]: { code, retryable } },
  }
}

const boundedMessage = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error)
  return text.length > 500 ? `${text.slice(0, 500)}...` : text
}

/** A vault path that points at a Markdown note, normalised the way Obsidian writes it. */
export function normalizeNotePath(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const value = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!value || value.length > MAX_PATH_CHARS || Array.from(value).some((char) => char.charCodeAt(0) < 32)) return undefined
  if (value.split('/').some((part) => part === '..' || part === '.' || part === '')) return undefined
  if (!/\.md$/i.test(value)) return undefined
  return value
}

/** A Markdown list item with a checkbox (`- [ ]`, `* [x]`, `1. [/]`), optionally inside a blockquote or callout. */
const TASK_LINE = /^(?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[[^\]\r\n]\](?:\s|$)/
const TASK_CHECKBOX = /^(?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+(\[[^\]\r\n]\])(?:\s|$)/
const checkboxOf = (text: string): string | undefined => TASK_CHECKBOX.exec(text)?.[1]

function closedArgs(args: unknown): JsonObject | string {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'Arguments must be an object.'
  const record = args as JsonObject
  for (const key of Object.keys(record)) if (key !== 'line' && key !== 'path') return `Unknown argument "${key}".`
  for (const key of ['line', 'path']) if (record[key] === undefined) return `Missing argument "${key}".`
  return record
}

const normalizeSpaces = (value: string): string => value.trim().replace(/\s+/g, ' ')

function levenshteinArrays(a: string[], b: string[]): number {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  const m = short.length
  const n = long.length
  let prev = new Int32Array(m + 1)
  let curr = new Int32Array(m + 1)
  for (let i = 0; i <= m; i++) prev[i] = i
  for (let j = 1; j <= n; j++) {
    curr[0] = j
    const bj = long[j - 1]
    for (let i = 1; i <= m; i++) {
      const cost = short[i - 1] === bj ? 0 : 1
      const del = prev[i] + 1
      const ins = curr[i - 1] + 1
      const sub = prev[i - 1] + cost
      curr[i] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub
    }
    const swap = prev
    prev = curr
    curr = swap
  }
  return prev[m]
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0
  const aChars = Array.from(a)
  const bChars = Array.from(b)
  let start = 0
  let aEnd = aChars.length
  let bEnd = bChars.length
  while (start < aEnd && start < bEnd && aChars[start] === bChars[start]) start++
  while (aEnd > start && bEnd > start && aChars[aEnd - 1] === bChars[bEnd - 1]) {
    aEnd--
    bEnd--
  }
  const m = aEnd - start
  const n = bEnd - start
  if (m === 0) return n
  if (n === 0) return m
  if (m * n > MAX_EDIT_DISTANCE_CELLS) {
    const cap = Math.max(1, Math.floor(MAX_EDIT_DISTANCE_CELLS / Math.max(1, Math.min(m, n))))
    const shortA = aChars.slice(start, start + Math.min(m, cap))
    const shortB = bChars.slice(start, start + Math.min(n, cap))
    const tailDiff = Math.abs(m - shortA.length - (n - shortB.length))
    return levenshteinArrays(shortA, shortB) + tailDiff
  }
  return levenshteinArrays(aChars.slice(start, aEnd), bChars.slice(start, bEnd))
}

function missingLineMessage(path: string, line: string, noteLines: string[]): string {
  const targetNorm = normalizeSpaces(line)
  const taskLines: Array<{ lineNumber: number; text: string; sameNormalized: boolean; distance: number }> = []
  for (let i = 0; i < noteLines.length; i++) {
    const text = noteLines[i]
    const trimmed = text.replace(/\s+$/, '')
    if (!TASK_LINE.test(trimmed)) continue
    taskLines.push({
      lineNumber: i + 1,
      text,
      sameNormalized: normalizeSpaces(trimmed) === targetNorm,
      distance: editDistance(line, trimmed),
    })
  }
  if (taskLines.length === 0) {
    return (
      `This line is not in the note "${path}" (the note contains 0 task lines). ` +
      `Read the note and copy the line exactly (including leading spaces and every character), or check the path.`
    )
  }
  taskLines.sort((a, b) => {
    if (a.sameNormalized !== b.sameNormalized) return a.sameNormalized ? -1 : 1
    if (a.distance !== b.distance) return a.distance - b.distance
    return a.lineNumber - b.lineNumber
  })
  const formatted: string[] = []
  let totalChars = 0
  for (const candidate of taskLines.slice(0, MAX_CANDIDATES)) {
    const omitted = `- line ${candidate.lineNumber}: (${candidate.text.length} characters; text omitted because it exceeds ${MAX_CANDIDATE_LINE_CHARS} characters)`
    let entry =
      candidate.text.length > MAX_CANDIDATE_LINE_CHARS
        ? omitted
        : `- line ${candidate.lineNumber}: ${JSON.stringify(candidate.text)}`
    let added = (formatted.length > 0 ? 1 : 0) + entry.length
    if (totalChars + added > MAX_CANDIDATE_TOTAL_CHARS) {
      if (formatted.length === 0) {
        entry = `- line ${candidate.lineNumber}: (${candidate.text.length} characters; text omitted to stay within the ${MAX_CANDIDATE_TOTAL_CHARS}-character candidate limit)`
        added = entry.length
        if (added <= MAX_CANDIDATE_TOTAL_CHARS) {
          formatted.push(entry)
          totalChars += added
        }
      }
      break
    }
    formatted.push(entry)
    totalChars += added
  }
  return [
    `This line is not in the note "${path}".`,
    `Closest task lines in "${path}" (showing ${formatted.length} of ${taskLines.length} task ${taskLines.length === 1 ? 'line' : 'lines'}; JSON strings preserve leading spaces):`,
    ...formatted,
    `Call toggle_done again with { "path": ${JSON.stringify(path)}, "line": <exact line string> }, or read the note and copy the line exactly (including leading spaces and every character).`,
  ].join('\n')
}

function statusError(status: TasksStatus): ToolResult | undefined {
  if (status.state === 'missing')
    return errorResult('TASKS_DISABLED', 'Tasks is not enabled; turn it on in Settings → Community plugins.')
  if (status.state === 'not_loaded')
    return errorResult('TASKS_NOT_READY', 'The Tasks plugin has not finished loading yet. Try again in a few seconds.', true)
  if (status.state === 'api_unavailable')
    return errorResult(
      'TASKS_API_UNAVAILABLE',
      `The installed Tasks plugin${status.version ? ` (version ${status.version})` : ''} does not offer ${status.missing.join(', ') || 'apiV1.executeToggleTaskDoneCommand'}. Update the Tasks plugin.`,
    )
  return undefined
}

function serializedResultChars(result: ToolResult & { structuredContent?: JsonObject }): number {
  const parts = result.content.map((part) => part.text)
  if (result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent))
  return parts.join('\n').length
}

async function toolToggleDone(ports: BridgePorts, args: unknown): Promise<ToolResult> {
  const record = closedArgs(args)
  if (typeof record === 'string') return errorResult('INVALID_ARGUMENT', record)
  if (typeof record.line !== 'string' || !record.line.trim())
    return errorResult('INVALID_ARGUMENT', 'line must be the task line text, for example "- [ ] Pay rent 📅 2026-12-01".')
  if (record.line.length > MAX_LINE_CHARS)
    return errorResult('INVALID_ARGUMENT', `line is ${record.line.length} characters; the limit is ${MAX_LINE_CHARS}.`)
  const trimmedEnd = record.line.replace(/[\r\n]+$/, '')
  const problems: string[] = []
  if (/[\r\n]/.test(trimmedEnd))
    problems.push('line must be exactly one task line without a line break. Pass one task per call.')
  const line = trimmedEnd.replace(/\s+$/, '')
  if (!TASK_LINE.test(line) && !/[\r\n]/.test(trimmedEnd))
    problems.push(
      'line is not a task line. It must be a Markdown list item with a checkbox, for example "- [ ] Pay rent" or "- [x] Pay rent".',
    )
  const path = normalizeNotePath(record.path)
  let candidate: string | undefined
  if (!path) {
    problems.push('path must be the vault path of a Markdown (.md) note, for example "Projects/Plan.md".')
    if (typeof record.path === 'string' && !/\.md$/i.test(record.path.trim())) {
      const completed = normalizeNotePath(`${record.path.trim()}.md`)
      if (completed && !completed.split('/').some((part) => part.startsWith('.')) && ports.noteExists(completed)) {
        candidate = completed
        problems.push(`An existing note has the completed path. Call toggle_done with "path": ${JSON.stringify(completed)} and an exact task line in "line".`)
      }
    }
  } else if (!ports.noteExists(path)) {
    problems.push(`path "${path}" is not an existing Markdown note in the vault.`)
  }
  if (problems.length) return errorResult('INVALID_ARGUMENT', problems.join('\n'), false, candidate ? { [META_EVIDENCE_PATHS]: [candidate] } : undefined)
  if (!path) return errorResult('INVALID_ARGUMENT', 'path must be the vault path of a Markdown (.md) note, for example "Projects/Plan.md".')

  // The Tasks plugin must be on. The tool list never depends on this, so approvals do not change when it toggles.
  const initialStatus = ports.tasks()
  const initialErr = statusError(initialStatus)
  if (initialErr) return initialErr

  let markdown: string
  try {
    markdown = await ports.readNote(path)
  } catch (error) {
    return errorResult('INTERNAL', `Could not read "${path}": ${boundedMessage(error)}`)
  }
  const noteLines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const matchedLineNumbers: number[] = []
  for (let i = 0; i < noteLines.length; i++) {
    if (noteLines[i].replace(/\s+$/, '') === line) matchedLineNumbers.push(i + 1)
  }
  if (matchedLineNumbers.length === 0) {
    return errorResult('INVALID_ARGUMENT', missingLineMessage(path, line, noteLines), false, { [META_EVIDENCE_PATHS]: [path] })
  }

  // Re-check after awaiting readNote in case Tasks was disabled or changed state mid-call.
  const currentStatus = ports.tasks()
  const currentErr = statusError(currentStatus)
  if (currentErr) return currentErr
  if (currentStatus.state !== 'ready') return errorResult('INTERNAL', 'Unexpected Tasks plugin state.')

  let output: unknown
  try {
    output = await Promise.resolve(currentStatus.api.executeToggleTaskDoneCommand(line, path))
  } catch (error) {
    const afterErr = statusError(ports.tasks())
    if (afterErr) return afterErr
    return errorResult('TASKS_FAILED', `The Tasks plugin could not check off this line: ${boundedMessage(error)}`)
  }
  if (typeof output !== 'string' || !output.trim()) {
    const afterErr = statusError(ports.tasks())
    if (afterErr) return afterErr
    return errorResult('TASKS_FAILED', 'The Tasks plugin returned no text for this line.')
  }

  const returned = output.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  const returnedLines = returned.split('\n')
  const count = returnedLines.length
  const fromBox = checkboxOf(line) ?? '(none)'
  const toBoxes = returnedLines.map((returnedLine) => checkboxOf(returnedLine) ?? '(none)')
  const locationLine =
    matchedLineNumbers.length === 1
      ? `Original line location: line ${matchedLineNumbers[0]}.`
      : `Original line location: the same line appears ${matchedLineNumbers.length} times (lines ${matchedLineNumbers.join(', ')}).`
  const transitionLine =
    count === 1
      ? `Checkbox transition: ${fromBox} → ${toBoxes[0]}.`
      : `Checkboxes: original line ${fromBox}; returned lines in order: ${toBoxes.map((box, i) => `${i + 1}) ${box}`).join(', ')}.`
  const countLine = `Tasks returned ${count} ${count === 1 ? 'line' : 'lines'}.`
  const targetPhrase =
    matchedLineNumbers.length === 1 ? 'exactly the original line' : 'the intended occurrence of the original line'
  const text = [
    [
      `The note "${path}" was NOT changed (computation only).`,
      locationLine,
      transitionLine,
      countLine,
    ].join('\n'),
    `Original line:\n${line}`,
    `Returned line${count === 1 ? '' : 's'} (${count}):\n${returned}`,
    `To apply this, edit ${targetPhrase} in "${path}" with the host's file edit tool so it goes through approval; ` +
      `${count === 1 ? 'replace it with the returned line.' : 'replace it with the returned lines in the order shown.'}`,
  ].join('\n\n')
  const result: ToolResult = { content: [{ type: 'text', text }], _meta: { [META_EVIDENCE_PATHS]: [path] } }
  const totalChars = serializedResultChars(result)
  if (totalChars > TOOL_MAX_RESULT_CHARS) {
    return errorResult(
      'TASKS_FAILED',
      `Not applied: the note "${path}" was NOT changed. The formatted result is ${totalChars} characters (limit ${TOOL_MAX_RESULT_CHARS}); ` +
        `Tasks returned ${count} ${count === 1 ? 'line' : 'lines'} (${returned.length} characters), so the full replacement text cannot be returned without cutting it. ` +
        `Shorten the task line in "${path}" or check it off directly in the note.`,
    )
  }
  return result
}

const GROUP_NAMES = 'backlink, cancelled, created, done, due, filename, folder, happens, heading, id, path, priority, recurrence, recurring, root, scheduled, start, status, status.name, status.type, tags, urgency'

function scanTasksBlocks(markdown: string): { blocks: Array<{ line: number; query: string }>; omitted: number } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Array<{ line: number; query: string }> = []
  let omitted = 0
  let i = 0
  if (lines[0]?.trimEnd() === '---') {
    const end = lines.findIndex((line, n) => n > 0 && ['---', '...'].includes(line.trimEnd()))
    if (end >= 0) i = end + 1
  }
  while (i < lines.length) {
    const open = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(lines[i])
    if (!open || (open[2][0] === '`' && open[3].includes('`'))) { i++; continue }
    const fence = open[2]
    let end = i + 1
    while (end < lines.length) {
      const close = lines[end].replace(/^ {0,3}/, '').trimEnd()
      if (close.length >= fence.length && [...close].every((c) => c === fence[0])) break
      end++
    }
    if (end === lines.length) break
    if (open[3].trim().split(/\s+/)[0].toLowerCase() === 'tasks') {
      if (blocks.length < 20) blocks.push({ line: i + 1, query: lines.slice(i + 1, end).join('\n') })
      else omitted++
    }
    i = end + 1
  }
  return { blocks, omitted }
}

/** The first lines of what Tasks shows in the note. They quote the query itself, which is the line to correct. */
function queryErrorText(error: unknown, limit: number): string {
  const message = error instanceof Error ? error.message : 'Tasks query failed.'
  return message.replace(/\r\n?/g, '\n').split('\n').filter((line) => line.trim()).slice(0, 2).join('\n').slice(0, limit)
}

type TaskCount = { tasks: number; notes: number }

const foundText = (found: TaskCount): string => `finds ${found.tasks} tasks in ${found.notes} notes`

/**
 * What quotation marks around a filter value do to a block, or null when they change nothing.
 * Tasks shows no error for them: the block is empty, or a "does not include" line leaves nothing out.
 */
function quotedFilterText(query: string, found: TaskCount, count: (query: string) => TaskCount, first: boolean, room: number): string | null {
  try {
    const scope = /^[ \t]*ignore global query[ \t]*$/im.test(query) ? 'ignore global query\n' : ''
    const plain = withoutDeadQuotes(query, (filter) => count(scope + filter).tasks)
    if (!plain) return null
    const without = count(plain.query)
    if (without.tasks === found.tasks) return null
    // The two lines differ by the marks alone. Shown without the first one, the second reads as what is already there.
    const lines = plain.lines.map(({ now, write }) => `\nNow: ${now}\nWrite: ${write}`).join('')
    const reason = first ? 'Tasks searches for the quotation marks too, and no task has them. Without them' : 'Without the quotation marks'
    return `${found.tasks === 0 ? 'shows no task' : foundText(found)}. ${reason} the block ${without.tasks === 0 ? 'shows no task' : foundText(without)}.${lines.length <= room ? lines : ''}`
  } catch { return null }
}

async function toolCheckNoteQueries(ports: BridgePorts, args: unknown): Promise<ToolResult> {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return errorResult('INVALID_ARGUMENT', 'Arguments must be an object.')
  const record = args as JsonObject
  for (const key of Object.keys(record)) if (key !== 'path') return errorResult('INVALID_ARGUMENT', `Unknown argument "${key}".`)
  if (record.path === undefined) return errorResult('INVALID_ARGUMENT', 'Missing argument "path".')
  const path = normalizeNotePath(record.path)
  if (!path) return errorResult('INVALID_ARGUMENT', 'path must be the vault path of a Markdown (.md) note, for example "Projects/Plan.md".')
  if (!ports.noteExists(path)) return errorResult('INVALID_ARGUMENT', `path "${path}" is not an existing Markdown note in the vault.`)
  let status = ports.tasks()
  let failure = statusError(status)
  if (failure) return failure
  if (status.state !== 'ready' || typeof status.api.queryTasks !== 'function') return errorResult('TASKS_API_UNAVAILABLE', 'The installed Tasks plugin does not offer apiV1.queryTasks. Update the Tasks plugin.')
  let markdown: string
  try { markdown = await ports.readNote(path) } catch { return errorResult('INTERNAL', `Could not read "${path}".`) }
  status = ports.tasks()
  failure = statusError(status)
  if (failure) return failure
  if (status.state !== 'ready' || typeof status.api.queryTasks !== 'function') return errorResult('TASKS_API_UNAVAILABLE', 'The installed Tasks plugin does not offer apiV1.queryTasks. Update the Tasks plugin.')
  const scan = scanTasksBlocks(markdown)
  const api = status.api
  const count = (query: string): TaskCount => {
    const tasks = api.queryTasks?.(query, path)
    if (!Array.isArray(tasks)) throw new Error('Tasks returned an invalid query result.')
    const paths = new Set<string>()
    for (const task of tasks as Array<{ path?: unknown } | null>) if (task && typeof task === 'object' && typeof task.path === 'string') paths.add(task.path)
    return { tasks: tasks.length, notes: paths.size }
  }
  const room = Math.min(400, Math.floor(2800 / Math.max(1, scan.blocks.length)))
  const blocks: JsonObject[] = []
  const details: string[] = []
  let errors = 0
  let quoted = 0
  for (const block of scan.blocks) {
    try {
      const found = count(block.query)
      const problem = quotedFilterText(block.query, found, count, quoted === 0, Math.min(400, Math.floor(4200 / scan.blocks.length)))
      if (problem) quoted++
      blocks.push({ line: block.line, ok: !problem, ...found })
      details.push(`Line ${block.line}: ${problem ?? `OK — ${found.tasks === 0 ? 'the block shows no task now' : foundText(found)}`}`)
    } catch (error) {
      errors++
      const message = queryErrorText(error, room)
      blocks.push({ line: block.line, ok: false, error: message })
      let detail = `Line ${block.line}: ${message}`
      const raw = error instanceof Error ? error.message : ''
      if (/^JavaScript is now disabled in Tasks queries by default\./.test(raw)) detail += '\nJavaScript is off in Tasks settings; only the user can turn it on.'
      const problem = /Problem line:\s*"((?:group|sort) by [\w.]+)(?:\s+reverse)?"/i.exec(raw)?.[1]
      if (problem && !GROUP_NAMES.split(', ').includes(problem.split(/\s+/)[2].toLowerCase())) {
        detail += `\nTasks groups by: ${GROUP_NAMES}. Tasks has no property for a person; a name written in task text cannot be a group.`
        if (ports.dataviewEnabled?.()) detail += ' A Dataview `TASK … GROUP BY outlinks[0]` block groups tasks by the first link in the task text.'
      }
      details.push(detail)
    }
  }
  // Show repeated guidance once to keep the result under the shared ceiling.
  const seen = new Set<string>()
  const compact = details.map((detail) => detail.split('\n').filter((line) => {
    if (!line.startsWith('Tasks groups by:') && !line.startsWith('JavaScript is off')) return true
    if (seen.has(line)) return false
    seen.add(line); return true
  }).join('\n'))
  const text = [`Checked ${blocks.length} blocks; ${quoted > 0 ? `${errors + quoted} with a problem` : `${errors} show an error`}.`, ...compact, ...(scan.omitted ? [`${scan.omitted} additional blocks were left out.`] : []), 'Callout-quoted tasks blocks are not checked.', ...(errors ? ['The note is saved as it is and those blocks show the error until they are corrected.'] : [])].join('\n')
  const result: ToolResult = { content: [{ type: 'text', text }], structuredContent: { path, blocks, omitted: scan.omitted }, _meta: { [META_EVIDENCE_PATHS]: [path] } }
  if (serializedResultChars(result) > TOOL_MAX_RESULT_CHARS) return errorResult('TASKS_FAILED', 'The query check result exceeds the result limit.')
  return result
}

const HOST_MEMBERS = ['describeAssets', 'readAsset', 'toolAvailability']

export function createBridgeRuntime(ports: BridgePorts, version: string): BridgeRuntime {
  let disposed = false
  const provider: Record<string, unknown> = {
    protocol: 'agentinterop',
    protocolVersion: 1,
    async describe(): Promise<JsonObject> {
      if (disposed) throw new Error('Provider disposed')
      // Verbex may have loaded after this plugin: re-check at every describe().
      syncHostMembers()
      return JSON.parse(JSON.stringify(buildDescriptor(version, ports.hostSupported(), ports.savedNoteHintSupported?.() === true))) as JsonObject
    },
    async callTool(name: string, args: unknown, ctx?: InvocationContext): Promise<ToolResult> {
      if (disposed) return errorResult('DISPOSED', 'Verbex Tasks Bridge is shutting down.')
      if (!(TOOL_NAMES as readonly string[]).includes(name)) return errorResult('UNKNOWN_TOOL', `Unknown tool "${name}".`)
      if (ctx?.signal?.aborted) return errorResult('CANCELLED', 'The call was cancelled.')
      if (!ports.hostSupported()) return errorResult('HOST_UNSUPPORTED', 'Verbex Tasks Bridge needs a newer Verbex.')
      try {
        const result = name === 'toggle_done' ? await toolToggleDone(ports, args) : await toolCheckNoteQueries(ports, args)
        return ctx?.signal?.aborted ? errorResult('CANCELLED', 'The call was cancelled.') : result
      } catch (error) {
        return errorResult('INTERNAL', `Unexpected error: ${boundedMessage(error)}`)
      }
    },
    async dispose(): Promise<void> {
      disposed = true
      for (const member of HOST_MEMBERS) Reflect.deleteProperty(provider, member)
    },
  }

  function syncHostMembers(): boolean {
    const supported = !disposed && ports.hostSupported()
    const present = Object.getOwnPropertyDescriptor(provider, 'describeAssets') !== undefined
    if (supported && !present) {
      // Own data properties, never getters: the host reads them without running provider code.
      Object.defineProperty(provider, 'describeAssets', {
        value: () => {
          if (disposed) throw new Error('Provider disposed')
          return describeAgentAssets()
        },
        enumerable: true,
        writable: true,
        configurable: true,
      })
      // host-capabilities-v1 section 8: hide-only availability, read live and never part of the approval digest.
      Object.defineProperty(provider, 'toolAvailability', {
        value: () => buildToolAvailability(() => ports.tasks(), () => ports.locale()),
        enumerable: true,
        writable: true,
        configurable: true,
      })
      Object.defineProperty(provider, 'readAsset', {
        value: (request: unknown) => {
          if (disposed) throw new Error('Provider disposed')
          return readAgentAsset(request)
        },
        enumerable: true,
        writable: true,
        configurable: true,
      })
    } else if (!supported && present) {
      for (const member of HOST_MEMBERS) Reflect.deleteProperty(provider, member)
    }
    return supported
  }

  syncHostMembers()
  return {
    provider,
    syncHostMembers,
    dispose() {
      disposed = true
      for (const member of HOST_MEMBERS) Reflect.deleteProperty(provider, member)
    },
  }
}
