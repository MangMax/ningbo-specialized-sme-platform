import { sql, type SQLWrapper } from 'drizzle-orm'
import { readTableSort } from '../../lib/table-sort'

export function tableOrderBy(raw: unknown, columns: Record<string, SQLWrapper>) {
  return readTableSort(raw, Object.keys(columns)).map(({ field, direction }) =>
    sql`${columns[field]!} ${direction === 'asc' ? sql`ASC` : sql`DESC`} NULLS LAST`,
  )
}
