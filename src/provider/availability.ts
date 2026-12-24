import { REQUIRED_API } from './capabilities'
import type { TasksStatus } from './hostSupport'
import { TOOL_NAMES, type ToolName } from './protocol'

/** host-capabilities-v1 section 8. Hide-only, unapproved: the descriptor never changes with it. */
export type ToolAvailability = { version: 1; unavailable: Array<{ name: string; reason: string }> }

type Locale = 'ko' | 'en'
const MAX_REASON = 200

const clip = (text: string): string => (text.length > MAX_REASON ? `${text.slice(0, MAX_REASON - 3)}...` : text)

/** Why a tool cannot work with this Tasks state (people-facing text), or undefined when it can. */
export function unavailableReason(tool: ToolName, status: TasksStatus, locale: Locale): string | undefined {
  const ko = locale === 'ko'
  switch (status.state) {
    case 'ready':
      if (tool === 'check_note_queries') {
        try {
          if (typeof status.api.queryTasks !== 'function') return ko ? '이 Tasks 판에는 쿼리 API가 없습니다' : 'This Tasks version has no query API (apiV1.queryTasks)'
        } catch { return ko ? '이 Tasks 판에는 쿼리 API가 없습니다' : 'This Tasks version has no query API (apiV1.queryTasks)' }
      }
      return undefined
    case 'missing':
      return ko ? 'Tasks가 꺼져 있습니다' : 'Tasks is turned off'
    case 'not_loaded':
      return ko ? 'Tasks가 아직 불러와지지 않았습니다' : 'Tasks has not finished loading yet'
    case 'api_unavailable': {
      const version = status.version
      const missing = status.missing.length ? status.missing.join(', ') : REQUIRED_API[tool].members.join(', ')
      return clip(
        ko
          ? `이 Tasks 판${version ? `(${version})` : ''}에는 완료 표시 API(${missing})가 없습니다`
          : `This Tasks version${version ? ` (${version})` : ''} has no check-off API (${missing})`,
      )
    }
  }
}

/** Builds the report. Never throws; the ports are called once. */
export function buildToolAvailability(readStatus: () => TasksStatus, readLocale: () => Locale): ToolAvailability {
  try {
    const status = readStatus()
    const locale = readLocale()
    const unavailable: ToolAvailability['unavailable'] = []
    for (const name of TOOL_NAMES) {
      const reason = unavailableReason(name, status, locale)
      if (reason) unavailable.push({ name, reason })
    }
    return { version: 1, unavailable }
  } catch {
    return { version: 1, unavailable: [] }
  }
}
