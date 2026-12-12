import { getTableColumns, inArray, sql } from 'drizzle-orm'
import { legacyEnterpriseOwners, legacyEnterpriseUscc, type PostgresJobTransaction } from '../../core/server/public'
import { matchCultivation } from './match'
import type { CultivationSource } from './source'
import { application, membership, session } from './tables'

function unresolved<T extends string | number>(source: { sourceId: T }[], accepted: { sourceId: T }[]) {
  const valid = new Set(accepted.map(row => row.sourceId))
  return source.map(row => row.sourceId).filter(id => !valid.has(id))
}

// These three tables contain source-owned columns only. The source key is immutable.
function sourceValues(table: typeof membership | typeof application | typeof session) {
  const { sourceId, ...fields } = getTableColumns(table)
  return Object.fromEntries(Object.entries(fields).map(([key, column]) =>
    [key, sql`excluded.${sql.identifier(column.name)}`]))
}

export interface PullCounts {
  memberships: number
  applications: number
  sessions: number
  pending: number
}

export async function syncCultivation(tx: PostgresJobTransaction, source: CultivationSource, checkCancelled: () => Promise<void>): Promise<PullCounts> {
  const owners = await legacyEnterpriseOwners(tx)
  const { memberships, applications, sessions: candidates } = matchCultivation(source, owners)

  async function batches<T>(rows: T[], write: (batch: T[]) => Promise<unknown>) {
    for (let offset = 0; offset < rows.length; offset += 500) {
      await checkCancelled()
      await write(rows.slice(offset, offset + 500))
    }
  }
  // A missing source row alone does not revoke its owner. A present but now
  // ambiguous row must no longer appear in the previous enterprise's history.
  await batches(unresolved(source.memberships, memberships), ids =>
    tx.update(membership).set({ enterpriseId: null }).where(inArray(membership.sourceId, ids)))
  await batches(unresolved(source.applications, applications), ids =>
    tx.update(application).set({ enterpriseId: null }).where(inArray(application.sourceId, ids)))

  // Detach old rounds before moving the parent. Reattach only the rows that
  // this snapshot explicitly links to the new owner's application.
  await batches(applications, async batch => {
    const owners = new Map(batch.map(row => [row.sourceId, row.enterpriseId]))
    const stored = await tx.select({ id: application.sourceId, owner: application.enterpriseId })
      .from(application).where(inArray(application.sourceId, [...owners.keys()]))
    const moved = stored.filter(row => row.owner !== owners.get(row.id)).map(row => row.id)
    if (moved.length) await tx.update(session).set({ applicationId: null }).where(inArray(session.applicationId, moved))
  })
  // A new detail may rely on its application alone. Once detached, a known
  // detail must identify the new owner explicitly, even on subsequent pulls.
  const missingCodes = source.sessions.filter(row => !legacyEnterpriseUscc(row.creditCode).code)
  const previousLinks = new Map<number, number | null>()
  await batches(missingCodes, async batch => {
    const stored = await tx.select({ id: session.sourceId, parent: session.applicationId })
      .from(session).where(inArray(session.sourceId, batch.map(row => row.sourceId)))
    for (const row of stored) previousLinks.set(row.id, row.parent)
  })
  const sessions = candidates.filter(row =>
    !previousLinks.has(row.sourceId) || previousLinks.get(row.sourceId) === row.applicationId)
  await batches(unresolved(source.sessions, sessions), ids =>
    tx.update(session).set({ applicationId: null }).where(inArray(session.sourceId, ids)))

  await batches(memberships, batch => tx.insert(membership).values(batch).onConflictDoUpdate({
    target: membership.sourceId, set: sourceValues(membership),
  }))
  await batches(applications, batch => tx.insert(application).values(batch).onConflictDoUpdate({
    target: application.sourceId, set: sourceValues(application),
  }))
  await batches(sessions, batch => tx.insert(session).values(batch).onConflictDoUpdate({
    target: session.sourceId, set: sourceValues(session),
  }))
  return {
    memberships: memberships.length, applications: applications.length, sessions: sessions.length,
    pending: source.memberships.length - memberships.length + source.applications.length - applications.length
      + source.sessions.length - sessions.length,
  }
}
