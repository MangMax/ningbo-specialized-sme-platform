import { asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { enterprise } from '../../../db/postgresql/enterprise-tables'
import { application, membership, session } from './tables'

export type CultivationHistory = NonNullable<Awaited<ReturnType<typeof readCultivationHistory>>>

export function readCultivationHistory(db: NodePgDatabase, enterpriseId: number) {
  return db.transaction(async tx => {
    const [owner] = await tx.select({ name: enterprise.name }).from(enterprise).where(eq(enterprise.id, enterpriseId))
    if (!owner) return null
    const memberships = await tx.select().from(membership)
      .where(eq(membership.enterpriseId, enterpriseId)).orderBy(asc(membership.sourceId))
    const applications = await tx.select().from(application)
      .where(eq(application.enterpriseId, enterpriseId))
      .orderBy(sql`${application.declareYear} DESC NULLS LAST`, desc(application.sourceId))
    const sessions = await tx.select().from(session)
      .where(inArray(session.applicationId, applications.map(row => row.sourceId)))
      .orderBy(asc(session.roundNumber), sql`${session.conductedAt} DESC NULLS LAST`, desc(session.sourceId))
    const grouped = Map.groupBy(sessions, row => row.applicationId)
    return {
      name: owner.name,
      memberships,
      latestYear: applications[0]?.declareYear ?? null,
      applications: applications.map(row => {
        const records = grouped.get(row.sourceId) ?? []
        return {
          ...row,
          sessions: records.map((record, index) => ({
            ...record,
            latestInRound: record.roundNumber != null && record.roundNumber !== records[index - 1]?.roundNumber,
          })),
        }
      }),
    }
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}
