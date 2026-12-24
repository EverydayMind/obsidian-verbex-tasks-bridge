import {
  JsonObject,
  META_CODE_BLOCK_LANGUAGES,
  META_EFFECT,
  META_GROUP,
  META_KEYWORDS,
  META_MAX_RESULT_CHARS,
  PLUGIN_ID,
} from './protocol'

export const MAX_LINE_CHARS = 2000
export const MAX_PATH_CHARS = 512
/** Per-tool result ceiling (host maximum is 40,000). The returned task text itself is cut lower, in provider.ts. */
export const TOOL_MAX_RESULT_CHARS = 8000
export const KEYWORDS = ['할 일', '작업 완료', '완료 처리', '완료 표시', '완료했', 'task', 'todo', 'to-do', 'action item', 'mark done', 'mark complete', 'mark as done', 'check off']
export const CODE_BLOCK_LANGUAGES = ['tasks']

const DESCRIPTION =
  'Computes the task line(s) that result from checking off one task, using the Tasks plugin rules (done date, recurrence; a recurring task returns two lines). ' +
  'line is the exact task line as it appears in the note; path is the vault path of the Markdown note that contains it. ' +
  'It does not change any file: apply the returned text with an edit of exactly that line through the host approval. ' +
  'It does not list or query tasks; to list tasks use a Dataview TASK query (Verbex Dataview Bridge, when available) or read the note.'

export function buildTools(hostAdvertises: boolean, savedNoteHintSupported = false): JsonObject[] {
  return [
    {
      name: 'toggle_done',
      description: DESCRIPTION,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          line: {
            type: 'string',
            minLength: 1,
            maxLength: MAX_LINE_CHARS,
            description: 'The exact task line, for example: - [ ] Pay rent 🔁 every month 📅 2026-12-01',
          },
          path: { type: 'string', minLength: 1, maxLength: MAX_PATH_CHARS, description: 'Vault path of the .md note that contains the line.' },
        },
        required: ['line', 'path'],
      },
      _meta: {
        [META_EFFECT]: 'pure',
        [META_GROUP]: 'core',
        [META_KEYWORDS]: [...KEYWORDS],
        [META_MAX_RESULT_CHARS]: TOOL_MAX_RESULT_CHARS,
        // New host-capabilities-v1 key; only emitted when the host advertises the contract.
        ...(hostAdvertises ? { [META_CODE_BLOCK_LANGUAGES]: [...CODE_BLOCK_LANGUAGES] } : {}),
      },
    },
    {
      name: 'check_note_queries',
      description: 'Runs the tasks code blocks of one saved Markdown note through the Tasks plugin and returns the error a person would see in the note, or how many tasks it finds in how many notes for each block. Read-only. It does not list the tasks.',
      inputSchema: { type: 'object', additionalProperties: false, properties: { path: { type: 'string', minLength: 1, maxLength: MAX_PATH_CHARS } }, required: ['path'] },
      _meta: {
        [META_EFFECT]: 'read', [META_GROUP]: 'core',
        [META_KEYWORDS]: ['tasks', 'tasks 쿼리', '할 일 쿼리', 'tasks query', 'task query'],
        [META_MAX_RESULT_CHARS]: TOOL_MAX_RESULT_CHARS,
        ...(hostAdvertises ? { [META_CODE_BLOCK_LANGUAGES]: ['tasks'] } : {}),
        ...(hostAdvertises && savedNoteHintSupported ? { 'dev.agentinterop/savedNoteTriggers': ['```tasks'] } : {}),
      },
    },
  ]
}

/** describe(): with no host advertisement the provider is present but offers no tools and no new _meta keys. */
export function buildDescriptor(version: string, hostAdvertises: boolean, savedNoteHintSupported = false): JsonObject {
  return {
    provider: {
      id: PLUGIN_ID,
      name: 'Verbex Tasks Bridge',
      version,
      description: 'Computes Tasks check-off results (including recurrence) for the Verbex AI agent; writes nothing.',
    },
    tools: hostAdvertises ? buildTools(true, savedNoteHintSupported) : [],
  }
}
