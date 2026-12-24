/**
 * The target-plugin API each tool needs. One table: the call path (tasksStatus) and the availability report
 * (toolAvailability) both read it, so "available" and "callable" cannot disagree. No imports.
 */
import type { ToolName } from './protocol'

export type RequiredApi = {
  /** Property of the Tasks plugin instance that holds the API object. */
  object: string
  /** Members of that object that must be functions. */
  members: readonly string[]
}

export const REQUIRED_API: Record<ToolName, RequiredApi> = {
  toggle_done: { object: 'apiV1', members: ['executeToggleTaskDoneCommand'] },
  check_note_queries: { object: 'apiV1', members: ['queryTasks'] },
}
