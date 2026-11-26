import type { BridgePorts } from '../src/provider/provider'
import type { TasksStatus } from '../src/provider/hostSupport'

/** Shaped like the Tasks 8.6.0 apiV1: executeToggleTaskDoneCommand(line, path) returns the toggled text (synchronously). */
export type FakeApi = {
  calls: Array<[string, string]>
  executeToggleTaskDoneCommand(line: string, path: string): unknown
}

export function fakeApi(result: string | ((line: string, path: string) => unknown) = (line) => line.replace('[ ]', '[x]')): FakeApi {
  const api: FakeApi = {
    calls: [],
    executeToggleTaskDoneCommand(line, path) {
      api.calls.push([line, path])
      return typeof result === 'function' ? result(line, path) : result
    },
  }
  return api
}

export function ports(
  options: { host?: boolean; locale?: 'ko' | 'en'; hostSupported?: () => boolean; api?: FakeApi; tasks?: TasksStatus; notes?: Record<string, string> } = {},
): BridgePorts {
  const notes = options.notes ?? {}
  return {
    hostSupported: options.hostSupported ?? (() => options.host ?? true),
    tasks: () => options.tasks ?? (options.api ? { state: 'ready', version: '8.6.0', api: options.api } : { state: 'missing' }),
    locale: () => options.locale ?? 'en',
    noteExists: (path) => path in notes,
    readNote: async (path) => notes[path] ?? '',
  }
}

export const texts = (result: { content: Array<{ text: string }> }): string => result.content.map((part) => part.text).join('\n')
export const evidenceOf = (result: { _meta?: Record<string, unknown> }): string[] =>
  ((result._meta ?? {})['dev.agentinterop/evidencePaths'] as string[] | undefined) ?? []
export const errorOf = (result: { _meta?: Record<string, unknown> }) =>
  (result._meta ?? {})['dev.agentinterop/error'] as { code: string; retryable: boolean } | undefined
