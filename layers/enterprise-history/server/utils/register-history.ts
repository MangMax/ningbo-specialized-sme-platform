import { eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { legacyEnterpriseOwners } from '../../../core/server/public'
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
  if (pendingVisits.length) {
    await tx.update(visit).set({ enterpriseId: null }).where(inArray(visit.sourceId, pendingVisits.map(Number)))
    for (const id of pendingVisits) visits.set(id, null)
  }
  if (pendingTransfers.length) {
    await tx.update(transfer).set({ enterpriseId: null }).where(inArray(transfer.sourceId, pendingTransfers))
  }
  const linked = await tx.select({ id: transfer.sourceId, owner: transfer.enterpriseId, visitId: transfer.sourceVisitId })
    .from(transfer).where(eq(transfer.visitLinkStatus, 'linked'))
  const stale = linked.filter(({ owner, visitId }) => owner == null || (visitId != null && visits.has(visitId) && visits.get(visitId) !== owner))
  if (stale.length) await tx.update(transfer).set({ visitLinkStatus: 'conflict' }).where(inArray(transfer.sourceId, stale.map(row => row.id)))
  let processed = 0
  for (const { enterpriseId, row } of plan.visits) {
    if (processed++ % 50 === 0 && await cancelled()) throw new Error('已取消')
    const { creditCode: _, sourceId, ...fields } = row
    const values = { enterpriseId, ...fields }
    await tx.insert(visit).values({ sourceId: Number(sourceId), ...values })
      .onConflictDoUpdate({ target: visit.sourceId, set: values })
  }
  for (const { enterpriseId, row, visitLinkStatus } of plan.transfers) {
    if (processed++ % 50 === 0 && await cancelled()) throw new Error('已取消')
    const { creditCode: _, sourceId, ...fields } = row
    const values = { enterpriseId, visitLinkStatus, ...fields }
    await tx.insert(transfer).values({ sourceId, ...values })
      .onConflictDoUpdate({ target: transfer.sourceId, set: values })
  }
  return plan.counts
}
