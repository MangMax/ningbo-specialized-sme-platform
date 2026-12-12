import { getTableColumns, sql } from 'drizzle-orm'
import { legacyEnterpriseOwners, type PostgresJobTransaction } from '../../core/server/public'
import { matchCultivation, type CultivationSource } from './source'
import { application, membership, session } from './tables'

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
  const { memberships, applications, sessions } = matchCultivation(source, owners)

  async function batches<T>(rows: T[], write: (batch: T[]) => Promise<unknown>) {
    for (let offset = 0; offset < rows.length; offset += 500) {
      await checkCancelled()
      await write(rows.slice(offset, offset + 500))
    }
  }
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
