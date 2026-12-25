/** `path includes "20 Meetings"` looks for the quotation marks as well. The marks have to close at the end of the filter. */
const QUOTED = /([A-Za-z.]+)(\s+(?:includes?|(?:does|do)\s+not\s+include)\s+)("[^"\n]+"|'[^'\n]+'|“[^”\n]+”|‘[^’\n]+’|`[^`\n]+`)(?=[ \t]*(?:$|[)\]}]))/gim

const MARK = /["'“‘`]/

export interface UnquotedQuery {
  query: string
  /** Each line with such marks, as it stands in the block and as it has to stand there. */
  lines: Array<{ now: string; write: string }>
}

/**
 * The query without the quotation marks that no task has, or null when it has none of them.
 * `finds` counts the tasks of a query that holds one filter only; marks that some task does have are left alone.
 */
export function withoutDeadQuotes(query: string, finds: (filter: string) => number): UnquotedQuery | null {
  const lines: UnquotedQuery['lines'] = []
  const corrected = query.replace(/\r\n?/g, '\n').split('\n').map((line) => {
    if (line.trimStart().startsWith('#') || !MARK.test(line)) return line
    const plain = line.replace(QUOTED, (whole: string, field: string, verb: string, value: string) => {
      const text = value.slice(1, -1)
      // A backslash at the end of a line would join it with the next one.
      return !text.endsWith('\\') && finds(`${field} includes ${value}`) === 0 ? `${field}${verb}${text}` : whole
    })
    if (plain !== line) lines.push({ now: line.trim(), write: plain.trim() })
    return plain
  })
  return lines.length > 0 ? { query: corrected.join('\n'), lines } : null
}
