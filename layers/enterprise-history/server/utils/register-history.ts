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
