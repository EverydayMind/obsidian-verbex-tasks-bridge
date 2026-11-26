import { buildToolAvailability } from './availability'
import { describeAgentAssets, readAgentAsset } from './agentSkills'
import { MAX_LINE_CHARS, MAX_PATH_CHARS, buildDescriptor } from './descriptor'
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

/** Each original/returned line block is cut at this length in the result text (the input line limit is 2,000). */
const RESULT_TEXT_CHARS = 4000

function errorResult(code: string, message: string, retryable = false): ToolResult {
  return { isError: true, content: [{ type: 'text', text: message }], _meta: { [META_ERROR]: { code, retryable } } }
}

const boundedMessage = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error)
  return text.length > 500 ? `${text.slice(0, 500)}...` : text
}

/** A vault path that points at a Markdown note, normalised the way Obsidian writes it. */
export function normalizeNotePath(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const value = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!value || value.length > MAX_PATH_CHARS || /[\u0000-\u001f]/.test(value)) return undefined
  if (value.split('/').some((part) => part === '..' || part === '.' || part === '')) return undefined
  if (!/\.md$/i.test(value)) return undefined
  return value
}

/** A Markdown list item with a checkbox (`- [ ]`, `* [x]`, `1. [/]`), optionally inside a blockquote or callout. */
const TASK_LINE = /^(?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[[^\]\r\n]\](?:\s|$)/

function closedArgs(args: unknown): JsonObject | string {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return 'Arguments must be an object.'
  const record = args as JsonObject
  for (const key of Object.keys(record)) if (key !== 'line' && key !== 'path') return `Unknown argument "${key}".`
  for (const key of ['line', 'path']) if (record[key] === undefined) return `Missing argument "${key}".`
  return record
}

const cut = (text: string): string => (text.length > RESULT_TEXT_CHARS ? `${text.slice(0, RESULT_TEXT_CHARS)}... (cut)` : text)

async function toolToggleDone(ports: BridgePorts, args: unknown): Promise<ToolResult> {
  const record = closedArgs(args)
  if (typeof record === 'string') return errorResult('INVALID_ARGUMENT', record)
  if (typeof record.line !== 'string' || !record.line.trim())
    return errorResult('INVALID_ARGUMENT', 'line must be the task line text, for example "- [ ] Pay rent 📅 2026-12-01".')
  if (record.line.length > MAX_LINE_CHARS)
    return errorResult('INVALID_ARGUMENT', `line is ${record.line.length} characters; the limit is ${MAX_LINE_CHARS}.`)
  const trimmedEnd = record.line.replace(/[\r\n]+$/, '')
  if (/[\r\n]/.test(trimmedEnd))
    return errorResult('INVALID_ARGUMENT', 'line must be exactly one task line without a line break. Pass one task per call.')
  const line = trimmedEnd.replace(/\s+$/, '')
  if (!TASK_LINE.test(line))
    return errorResult(
      'INVALID_ARGUMENT',
      'line is not a task line. It must be a Markdown list item with a checkbox, for example "- [ ] Pay rent" or "- [x] Pay rent".',
    )
  const path = normalizeNotePath(record.path)
  if (!path)
    return errorResult('INVALID_ARGUMENT', 'path must be the vault path of a Markdown (.md) note, for example "Projects/Plan.md".')
  if (!ports.noteExists(path))
    return errorResult('INVALID_ARGUMENT', `path "${path}" is not an existing Markdown note in the vault.`)

  // The Tasks plugin must be on. The tool list never depends on this, so approvals do not change when it toggles.
  const status = ports.tasks()
  if (status.state === 'missing')
    return errorResult('TASKS_DISABLED', 'Tasks is not enabled; turn it on in Settings → Community plugins.')
  if (status.state === 'not_loaded')
    return errorResult('TASKS_NOT_READY', 'The Tasks plugin has not finished loading yet. Try again in a few seconds.', true)
  if (status.state === 'api_unavailable')
    return errorResult(
      'TASKS_API_UNAVAILABLE',
      `The installed Tasks plugin${status.version ? ` (version ${status.version})` : ''} does not offer ${status.missing.join(', ') || 'apiV1.executeToggleTaskDoneCommand'}. Update the Tasks plugin.`,
    )

  let markdown: string
  try {
    markdown = await ports.readNote(path)
  } catch (error) {
    return errorResult('INTERNAL', `Could not read "${path}": ${boundedMessage(error)}`)
  }
  const present = markdown
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .some((candidate) => candidate.replace(/\s+$/, '') === line)
  if (!present)
    return errorResult(
      'INVALID_ARGUMENT',
      `This line is not in the note "${path}"; read the note and copy the line exactly (including leading spaces and every character).`,
    )

  let output: unknown
  try {
    output = status.api.executeToggleTaskDoneCommand(line, path)
    if (output && typeof (output as { then?: unknown }).then === 'function') output = await (output as Promise<unknown>)
  } catch (error) {
    return errorResult('TASKS_FAILED', `The Tasks plugin could not check off this line: ${boundedMessage(error)}`)
  }
  if (typeof output !== 'string' || !output.trim())
    return errorResult('TASKS_FAILED', 'The Tasks plugin returned no text for this line.')

  const returned = output.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
  const count = returned.split('\n').length
  const text = [
    `Original line:\n${cut(line)}`,
    `Returned line${count === 1 ? '' : 's'} (${count}${count === 1 ? '' : ', the recurring task adds its next occurrence'}):\n${cut(returned)}`,
    `The note "${path}" was NOT changed. To apply this, edit exactly the original line in "${path}" with the host's file edit tool so it goes through approval; ` +
      `${count === 1 ? 'replace it with the returned line.' : 'replace it with the returned lines in the order shown.'}`,
  ].join('\n\n')
  return { content: [{ type: 'text', text }], _meta: { [META_EVIDENCE_PATHS]: [path] } }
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
      return JSON.parse(JSON.stringify(buildDescriptor(version, ports.hostSupported()))) as JsonObject
    },
    async callTool(name: string, args: unknown, ctx?: InvocationContext): Promise<ToolResult> {
      if (disposed) return errorResult('DISPOSED', 'Verbex Tasks Bridge is shutting down.')
      if (!(TOOL_NAMES as readonly string[]).includes(name)) return errorResult('UNKNOWN_TOOL', `Unknown tool "${name}".`)
      if (ctx?.signal?.aborted) return errorResult('CANCELLED', 'The call was cancelled.')
      if (!ports.hostSupported()) return errorResult('HOST_UNSUPPORTED', 'Verbex Tasks Bridge needs a newer Verbex.')
      try {
        const result = await toolToggleDone(ports, args)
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
