import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

export async function canonicalEnterpriseId(db: Pick<NodePgDatabase, 'execute'>, enterpriseId: number) {
  const { rows: [owner] } = await db.execute<{ id: string; cycle: boolean }>(sql`
    WITH RECURSIVE chain(id) AS (
      SELECT id FROM enterprise WHERE id = ${enterpriseId}
      UNION ALL
      SELECT m.into_enterprise_id FROM chain c JOIN enterprise_merge m ON m.from_enterprise_id = c.id
    ) CYCLE id SET cycle USING path
    SELECT c.id, c.cycle FROM chain c
    WHERE c.cycle OR NOT EXISTS (SELECT 1 FROM enterprise_merge m WHERE m.from_enterprise_id = c.id)`)
  if (owner?.cycle) throw new Error('Enterprise identity merge cycle')
  return owner ? Number(owner.id) : null
}

// The merge guard locks both endpoints and only permits appending to a current owner.
// Starting at the locked roots also finds old codes added to this batch since planning.
export async function enterpriseBatchMembers(db: Pick<NodePgDatabase, 'execute'>, ids: number[]) {
  const { rows } = await db.execute<{ id: string; owner: string; uscc: string }>(sql`
    WITH RECURSIVE members(id, owner) AS (
      SELECT e.id, e.id FROM enterprise e
      WHERE e.id = ANY(${sql.param(ids)}::bigint[])
        AND NOT EXISTS (SELECT 1 FROM enterprise_merge m WHERE m.from_enterprise_id = e.id)
      UNION ALL
      SELECT m.from_enterprise_id, p.owner FROM members p
      JOIN enterprise_merge m ON m.into_enterprise_id = p.id
    )
    SELECT p.id, p.owner, e.uscc_norm AS uscc FROM members p
    JOIN enterprise e ON e.id = p.id WHERE e.uscc_norm IS NOT NULL`)
  return rows.map(row => ({ id: Number(row.id), owner: Number(row.owner), uscc: row.uscc }))
}
