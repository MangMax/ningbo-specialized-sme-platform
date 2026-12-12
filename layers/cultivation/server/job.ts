import { inArray } from 'drizzle-orm'
import { job } from '../../../db/postgresql/job-tables'
import {
  legacyEnterpriseSourceConfigured, legacyPullActor, legacyPullAuthorization,
  legacyPullParameters, retryLegacyPull, type JobSpec,
} from '../../core/server/public'
import { cultivationManifest } from '../manifest'
import { readCultivationSource } from './source'
import { syncCultivation, type PullCounts } from './sync'

const kind = cultivationManifest.jobKinds[0].kind
const cancelled = Symbol('cancelled')
const readError = '无法读取培育与申报数据，请核对旧源连接后重试。'

export const cultivationPullSpec: JobSpec = {
  kind, status: 'ready', summary: '从旧源拉取培育原单、申报和辅导记录',
  maxPending: 1, deduplicateRequest: true, total: () => 0,
  paramsHint: '{ clientRequestId: UUID }',
  parse(raw) {
    const parsed = legacyPullParameters.safeParse(raw)
    return parsed.success ? { ok: true, params: parsed.data } : { ok: false, message: '请提供拉取请求标识。' }
  },
  postgres: {
    ...legacyPullAuthorization(legacyEnterpriseSourceConfigured),
    async run(ctx) {
      const result = ctx.previousCheckpoint?.result ?? null
      if (!legacyPullActor(ctx.executionPrincipal, kind)) return { result, error: '缺少同步授权。' }
      if (await ctx.cancelled()) return { result, cancelled: true }
      let source
      try {
        source = await readCultivationSource(ctx.signal)
      } catch {
        return await ctx.cancelled() ? { result, cancelled: true } : { result, error: readError }
      }
      const total = source.memberships.length + source.applications.length + source.sessions.length
      if (!result) await ctx.progress(0, total)
      try {
        const result = await ctx.db.transaction(async tx => {
          const counts = await syncCultivation(tx, source, async () => {
            if (await ctx.cancelled()) throw cancelled
          })
          if (await ctx.cancelled()) throw cancelled
          await ctx.checkpoint(counts, tx, { done: total, total })
          return counts
        }, { isolationLevel: 'repeatable read' })
        return { result }
      } catch (error) {
        if (error === cancelled) return { result, cancelled: true }
        throw error
      }
    },
    taskCenter: {
      retry: retryLegacyPull,
      async summaries(db, ids, _detail, access) {
        if (!access.authorized) return new Map()
        const rows = await db.select({ id: job.id, state: job.state, result: job.result, error: job.error })
          .from(job).where(inArray(job.id, ids))
        return new Map(rows.map(row => {
          const counts: PullCounts | null = row.result ? JSON.parse(row.result) : null
          const retry = row.state === 'failed' || row.state === 'cancelled'
          return [row.id, {
            progress: {
              unit: '条源记录',
              ...(!counts && (row.state === 'queued' || row.error === readError) && { total: null }),
              ...(counts && {
                total: counts.memberships + counts.applications + counts.sessions + counts.pending,
                stage: `培育原单 ${counts.memberships} · 申报 ${counts.applications} · 辅导 ${counts.sessions} · 待核 ${counts.pending}`,
              }),
            },
            ...(row.error === readError && { error: readError }),
            ...(retry && { capabilities: { retry: access.writable && legacyEnterpriseSourceConfigured(), cancel: false, retryItemIds: [], reason: '重新读取旧源并按来源编号更新。' } }),
          }]
        }))
      },
    },
  },
}
