import { readTableSort, encodeTableSort } from '../table-sort'

export const logSortLabels = { timestamp: '时间', source: '来源', module: '模块', level: '级别' }
export type LogSortField = keyof typeof logSortLabels
export const logSortRules = (raw: unknown) => readTableSort(raw, Object.keys(logSortLabels))

export function readLogCursor(cursor: string, sort: string) {
  if (cursor.length > 2048) return null
  try {
    const [saved, seq, values] = JSON.parse(Buffer.from(cursor, 'base64url').toString())
    if (saved !== sort || !Number.isSafeInteger(seq) || seq < 1 || !Array.isArray(values)) return null
    if (values.length !== logSortRules(sort).length || !values.every(v => v === null || typeof v === 'string' && v.length <= 128 && !v.includes('\u0000'))) return null
    return { seq: seq as number, values: values as (string | null)[] }
  } catch { return null }
}

export function validatedLogSort(raw: unknown) {
  return encodeTableSort(logSortRules(raw))
}
