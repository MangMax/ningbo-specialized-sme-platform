import { inArray } from 'drizzle-orm'
import { job } from '../../../../db/postgresql/job-tables'
import type { TaskSummaryProjection } from '../../../core/lib/task-center'
import {
  legacyEnterpriseSourceConfigured, legacyPullActor, legacyPullAuthorization, legacyPullParameters,
  retryLegacyPull, withLegacyEnterpriseSource, type JobSpec,
} from '../../../core/server/public'
import { HISTORY_PULL, type HistoryPullResult } from '../../lib/history'
import { registerHistory, type SourceTransfer, type SourceVisit } from './register-history'

const sourceFailure = '无法读取走访与转办原单，请核对只读旧源连接及权限后重试。'

function readHistory(signal: AbortSignal) {
  return withLegacyEnterpriseSource(signal, async query => {
    const visits = await query<SourceVisit>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */
      CAST(id AS CHAR) AS sourceId, credit_code AS creditCode, declare_year AS declareYear,
      visit_date AS visitDate, visit_type AS visitType, save_status AS saveStatus,
      enterprise_appeal_record AS enterpriseAppealRecord, appeal_resolution_suggestion AS appealResolutionSuggestion
      FROM enterprise_visit ORDER BY id`)
    const transfers = await query<SourceTransfer>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */
      CAST(id AS CHAR) AS sourceId, credit_code AS creditCode, transfer_no AS transferNo,
      CAST(visit_id AS CHAR) AS sourceVisitId, review_status AS reviewStatus, transfer_note AS transferNote,
      review_comment AS reviewComment, submitted_at AS submittedAt, reviewed_at AS reviewedAt
      FROM visit_transfer ORDER BY id`)
    return { visits, transfers }
  })
}

export const historyPullSpec: JobSpec = {
  kind: HISTORY_PULL,
  status: 'ready',
  summary: '同步旧系统走访与转办原单，不发起审批。',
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
      if (!legacyPullActor(ctx.executionPrincipal, HISTORY_PULL)) return { result, error: '缺少同步授权。' }
      if (await ctx.cancelled()) return { result, cancelled: true }
      let source
      try {
        if (!legacyEnterpriseSourceConfigured()) throw new Error(sourceFailure)
        source = await readHistory(ctx.signal)
      } catch {
        return await ctx.cancelled() ? { result, cancelled: true } : { result, error: sourceFailure }
      }
      const total = source.visits.length + source.transfers.length
      if (!result) await ctx.progress(0, total)
      try {
        const counts = await ctx.db.transaction(async tx => {
          const receipt = await registerHistory(tx, source, ctx.cancelled)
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
          const counts: HistoryPullResult | null = row.result && JSON.parse(row.result)
          summaries.set(row.id, {
            progress: {
              unit: '张原单',
              ...(!counts && (row.state === 'queued' || row.error === sourceFailure) && { total: null }),
              ...(counts && { stage: `走访 ${counts.visits} · 转办 ${counts.transfers} · 身份待核 ${counts.pending} · 缺走访 ${counts.missing} · 关联冲突 ${counts.conflicts}` }),
            },
            ...(counts && { enterpriseHistoryPull: counts }),
            ...(row.error === sourceFailure && { error: sourceFailure }),
            capabilities: { retry, retryItemIds: [], cancel: false, reason: retry ? '重新拉取原单' : '' },
          })
        }
        return summaries
      },
    },
  },
}
