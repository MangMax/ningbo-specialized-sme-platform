import { getTableColumns, or, sql } from 'drizzle-orm'
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core'

// For source-owned rows only. Drizzle does not expose PostgreSQL's EXCLUDED
// columns or null-safe IS DISTINCT FROM in its conflict-update builder.
export function sourceRowChange(table: PgTable & { sourceId: PgColumn }) {
  const { sourceId, ...fields } = getTableColumns(table)
  const updates = Object.entries(fields).map(([key, column]) => ({
    key, column, incoming: sql`excluded.${sql.identifier(column.name)}`,
  }))
  return {
    target: table.sourceId,
    set: Object.fromEntries(updates.map(({ key, incoming }) => [key, incoming])),
    setWhere: or(...updates.map(({ column, incoming }) => sql`${column} IS DISTINCT FROM ${incoming}`)),
  }
}
