import { inArray } from 'drizzle-orm'
import { job } from '../../../../db/postgresql/job-tables'
import type { TaskSummaryProjection } from '../../../core/lib/task-center'
import {
  legacyEnterpriseSourceConfigured, legacyPullActor, legacyPullAuthorization, legacyPullParameters,
  retryLegacyPull, type JobSpec, type PostgresJobTransaction,
} from '../../../core/server/public'
import { HISTORY_PULL, serviceJobs, type HistoryPullResult } from '../../lib/history'
import { readHistory, readServicesSource } from './history-source'
import { registerHistory } from './register-history'
import { syncServices, type ServiceSource } from './service-history'

function pull<Source, Result extends object>(
  kind: string, summary: string, sourceFailure: string,
  read: (signal: AbortSignal) => Promise<Source>,
  count: (source: Source) => number,
  save: (tx: PostgresJobTransaction, source: Source, cancelled: () => Promise<boolean>) => Promise<Result>,
  describe: (result: Result) => string,
  projection: (result: Result) => TaskSummaryProjection = () => ({}),
): JobSpec {
  return {
    kind, status: 'ready', summary,
    paramsHint: '{ clientRequestId: UUID }',
    maxPending: 1,
    deduplicateRequest: true,
    total: () => 0,
    parse(raw) {
      const parsed = legacyPullParameters.safeParse(raw)
      return parsed.success ? { ok: true, params: parsed.data } : { ok: false, message: '请提供本次拉取的请求标识。' }
    },
    postgres: {
      ...legacyPullAuthorization(legacyEnterpriseSourceConfigured),
      async run(ctx) {
        const result = ctx.previousCheckpoint?.result ?? null
        if (!legacyPullActor(ctx.executionPrincipal, kind)) return { result, error: '缺少同步授权。' }
        if (await ctx.cancelled()) return { result, cancelled: true }
        let source
        try {
          if (!legacyEnterpriseSourceConfigured()) throw new Error(sourceFailure)
          source = await read(ctx.signal)
        } catch {
          return await ctx.cancelled() ? { result, cancelled: true } : { result, error: sourceFailure }
        }
        const total = count(source)
        if (!result) await ctx.progress(0, total)
        try {
          const counts = await ctx.db.transaction(async tx => {
            const receipt = await save(tx, source, ctx.cancelled)
            if (await ctx.cancelled()) throw new Error('已取消')
            await ctx.checkpoint(receipt, tx, { done: total, total })
            return receipt
          }, { isolationLevel: 'repeatable read' })
          return { result: counts }
        } catch (error) {
          if (await ctx.cancelled()) return { result, cancelled: true }
          throw error
        }
      },
      taskCenter: {
        retry: retryLegacyPull,
        async summaries(db, ids, _detail, access) {
          const summaries = new Map<string, TaskSummaryProjection>()
          if (!access.authorized) return summaries
          const rows = await db.select({ id: job.id, state: job.state, result: job.result, error: job.error })
            .from(job).where(inArray(job.id, ids))
          for (const row of rows) {
            const retry = access.writable && legacyEnterpriseSourceConfigured() && (row.state === 'failed' || row.state === 'cancelled')
            const counts: Result | null = row.result && JSON.parse(row.result)
            summaries.set(row.id, {
              progress: {
                unit: '张原单',
                ...(!counts && (row.state === 'queued' || row.error === sourceFailure) && { total: null }),
                ...(counts && { stage: describe(counts) }),
              },
              ...(counts && projection(counts)),
              ...(row.error === sourceFailure && { error: sourceFailure }),
              capabilities: { retry, retryItemIds: [], cancel: false, reason: retry ? '重新拉取原单' : '' },
            })
          }
          return summaries
        },
      },
    },
  }
}

export const historyPullSpec = pull(
  HISTORY_PULL, '同步旧系统走访与流转原单，不发起审批。', '无法读取走访与转办原单，请核对只读旧源连接及权限后重试。',
  readHistory, s => s.visits.length + s.transfers.length, registerHistory,
  (r: HistoryPullResult) => `走访 ${r.visits} · 流转 ${r.transfers} · 身份待核 ${r.pending} · 缺走访 ${r.missing} · 关联冲突 ${r.conflicts}`,
  counts => ({ enterpriseHistoryPull: counts }),
)

function serviceJob(job: typeof serviceJobs[number]) {
  return pull(
    job.kind, job.pullDescription, '无法读取' + job.group.label + '原单，请核对只读旧源连接及权限后重试。',
    signal => readServicesSource(job.group.id, signal),
    (data: ServiceSource) => data.kind === 'demand' ? data.requests.length
      : data.tasks.length + (data.kind === 'training' ? data.assignments.length : data.rounds.length),
    syncServices, r => `已读 ${r.count} · 归属或关联待核 ${r.pending}`,
  )
}

export const demandPullSpec = serviceJob(serviceJobs[0])
export const trainingPullSpec = serviceJob(serviceJobs[1])
export const servicePullSpec = serviceJob(serviceJobs[2])
