import { and, count, eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { importBatch, importReceipt } from '../../../../db/postgresql/import-tables'

export async function countFileImportReferences(db: NodePgDatabase, kind: string, ids: readonly number[]) {
  const rows = await db.select({ id: importBatch.sourceIdentity, uses: count() }).from(importBatch)
    .where(and(eq(importBatch.sourceKind, kind), inArray(importBatch.sourceIdentity, ids.map(String))))
    .groupBy(importBatch.sourceIdentity)
  return new Map(rows.map(row => [Number(row.id), row.uses]))
}

/** The caller's transaction owns the source writes, batch and per-item receipt together. */
export async function recordFileImport<T extends { ok: true; kind: string; ref: string }>(
  tx: NodePgDatabase, source: { kind: string; fileId: number; sha256: string; requestHash: string },
  write: () => Promise<T[]>,
) {
  const idempotencyKey = source.kind + ':' + source.requestHash
  const now = new Date().toISOString()
  const [batch] = await tx.insert(importBatch).values({ sourceKind: source.kind, sourceIdentity: String(source.fileId),
    sourceSha256: source.sha256, idempotencyKey, status: 'committed', createdAt: now, committedAt: now })
    .onConflictDoNothing({ target: importBatch.idempotencyKey }).returning({ id: importBatch.id })
  if (!batch) {
    const [saved] = await tx.select({ receiptId: importReceipt.id, items: importReceipt.itemResults }).from(importBatch)
      .innerJoin(importReceipt, eq(importReceipt.batchId, importBatch.id)).where(eq(importBatch.idempotencyKey, idempotencyKey))
    if (!saved?.items) throw new Error('缺少已提交批次的回执。')
    return { receiptId: saved.receiptId, items: JSON.parse(saved.items) as T[] }
  }
  const items = await write()
  const [receipt] = await tx.insert(importReceipt).values({ batchId: batch.id, operation: 'commit', requestHash: source.requestHash,
    status: 'committed', itemResults: JSON.stringify(items), summary: JSON.stringify({ written: items.length, skipped: 0, failed: 0 }),
    createdAt: now, completedAt: now }).returning({ id: importReceipt.id })
  return { receiptId: receipt!.id, items }
}
