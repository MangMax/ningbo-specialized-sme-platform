import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { legacyEnterpriseOwners, sourceRowChange } from '../../../core/server/public'
import { planHistory } from './plan-history'
import { transfer, visit } from './tables'

type SourceRow = { sourceId: string; creditCode: string | null }
export type SourceVisit = SourceRow & Omit<typeof visit.$inferSelect, 'enterpriseId' | 'sourceId'>
export type SourceTransfer = SourceRow & Omit<typeof transfer.$inferSelect, 'enterpriseId' | 'visitLinkStatus'>

export async function registerHistory(
  tx: NodePgDatabase, source: { visits: SourceVisit[]; transfers: SourceTransfer[] }, cancelled: () => Promise<boolean>,
) {
  const plan = planHistory(await legacyEnterpriseOwners(tx), source.visits, source.transfers)
  // Detach only records explicitly seen with uncertain ownership. Missing
  // source rows retain their history, but cannot link to another owner's visit.
  const visits = new Map<string, number | null>(plan.visits.map(({ enterpriseId, row }) => [row.sourceId, enterpriseId]))
  const transfers = new Set(plan.transfers.map(({ row }) => row.sourceId))
  const pendingVisits = source.visits.map(row => row.sourceId).filter(id => !visits.has(id))
  const pendingTransfers = source.transfers.map(row => row.sourceId).filter(id => !transfers.has(id))
  // Keep each IN list well below the PostgreSQL bind limit, in the same snapshot transaction.
  async function batches<T>(rows: T[], write: (batch: T[]) => Promise<unknown>) {
    for (let offset = 0; offset < rows.length; offset += 1000) {
      if (await cancelled()) throw new Error('已取消')
      await write(rows.slice(offset, offset + 1000))
    }
  }
  await batches(pendingVisits, ids =>
    tx.update(visit).set({ enterpriseId: null }).where(and(isNotNull(visit.enterpriseId), inArray(visit.sourceId, ids.map(Number)))))
  for (const id of pendingVisits) visits.set(id, null)
  await batches(pendingTransfers, ids =>
    tx.update(transfer).set({ enterpriseId: null }).where(and(isNotNull(transfer.enterpriseId), inArray(transfer.sourceId, ids))))
  const linked = await tx.select({ id: transfer.sourceId, owner: transfer.enterpriseId, visitId: transfer.sourceVisitId })
    .from(transfer).where(eq(transfer.visitLinkStatus, 'linked'))
  const stale = linked.filter(({ owner, visitId }) => owner == null || (visitId != null && visits.has(visitId) && visits.get(visitId) !== owner))
  await batches(stale.map(row => row.id), ids =>
    tx.update(transfer).set({ visitLinkStatus: 'conflict' }).where(inArray(transfer.sourceId, ids)))
  await batches(plan.visits, batch => tx.insert(visit).values(
    batch.map(({ enterpriseId, row: { sourceId, creditCode: _, ...fields } }) => ({
      sourceId: Number(sourceId), enterpriseId, ...fields,
    })),
  ).onConflictDoUpdate(sourceRowChange(visit)))
  await batches(plan.transfers, batch => tx.insert(transfer).values(
    batch.map(({ enterpriseId, visitLinkStatus, row: { creditCode: _, ...fields } }) => ({
      enterpriseId, visitLinkStatus, ...fields,
    })),
  ).onConflictDoUpdate(sourceRowChange(transfer)))
  return plan.counts
}
