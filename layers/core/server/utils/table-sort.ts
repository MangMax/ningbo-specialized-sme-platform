import { asc, desc, isNull, type SQLWrapper } from 'drizzle-orm'
import { readTableSort } from '../../lib/table-sort'

export function tableOrderBy(raw: unknown, columns: Record<string, SQLWrapper>) {
  return readTableSort(raw, Object.keys(columns)).flatMap(({ field, direction }) => {
    const column = columns[field]!
    return [asc(isNull(column)), direction === 'asc' ? asc(column) : desc(column)]
  })
}
