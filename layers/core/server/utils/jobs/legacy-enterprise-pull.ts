import { and, eq, inArray, max } from 'drizzle-orm'
import { legacyPullActor, legacyPullAuthorization, legacyPullParameters, retryLegacyPull } from './legacy-pull'
import { job } from '../../../../../db/postgresql/job-tables'
import { LEGACY_ENTERPRISE_PULL_KIND, type LegacyEnterprisePullResult } from '../../../lib/legacy-enterprise-pull'
import type { TaskSummaryProjection } from '../../../lib/task-center'
import type { JobSpec } from '../job-contract'
import { planLegacyEnterpriseDirectory, updateLegacyEnterpriseDirectoryBatch } from '../legacy-enterprise-directory'
import { legacyEnterpriseSourceConfigured } from './legacy-mysql'
import { readLegacyEnterpriseSource } from './legacy-enterprise-source'

const sourceReadError = '无法读取受控旧源，请核对连接配置后重新拉取。'
const cancelled = Symbol('legacy-enterprise-pull-cancelled')
// A renamed enterprise can hold two name advisory locks. Bound them per transaction.
const enterpriseBatchSize = 250

export const legacyEnterprisePullSpec: JobSpec = {
  kind: LEGACY_ENTERPRISE_PULL_KIND,
  status: 'ready',
  summary: '由登录管理员或定时服务从受控只读旧源同步已核准企业基本资料。',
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
      const actor = legacyPullActor(ctx.executionPrincipal, LEGACY_ENTERPRISE_PULL_KIND)
      let result = (ctx.previousCheckpoint?.result ?? null) as LegacyEnterprisePullResult | null
      if (!actor) return { result, error: '缺少同步授权。' }
      if (await ctx.cancelled()) return { result, cancelled: true }
      let rows
      try {
        if (!legacyEnterpriseSourceConfigured()) throw new Error('Source is not configured')
        rows = await readLegacyEnterpriseSource(ctx.signal)
      } catch {
        if (await ctx.cancelled()) return { result, cancelled: true }
        return { result, error: sourceReadError }
      }
      if (!result) await ctx.progress(0, rows.length)
      const checkCancelled = async () => {
        if (await ctx.cancelled()) throw cancelled
      }
      // A new source read can reorder or change already committed rows. Revalidate
      // every match, accumulate only actual writes and recount current field issues.
      const checkpoint = ctx.previousCheckpoint?.progress
      let fieldIssues = 0
      try {
        const plan = await ctx.db.transaction(tx => planLegacyEnterpriseDirectory(tx, rows), {
          isolationLevel: 'repeatable read', accessMode: 'read only',
        })
        const entries = [...plan.matches].sort(([left], [right]) => left - right)
        let done = plan.pending
        for (let start = 0; start < Math.max(1, entries.length); start += enterpriseBatchSize) {
          await checkCancelled()
          const batch = entries.slice(start, start + enterpriseBatchSize)
          const nextDone = done + batch.reduce((sum, [, group]) => sum + group.length, 0)
          const previous: LegacyEnterprisePullResult | null = result
          result = await ctx.db.transaction(async tx => {
            const counts = batch.length
              ? await updateLegacyEnterpriseDirectoryBatch(tx, plan, batch, { jobId: ctx.jobId, actor })
              : { updated: 0, fieldIssues: 0 }
            await checkCancelled()
            fieldIssues += counts.fieldIssues
            // Rechecking unchanged batches must not roll progress back on another interruption.
            if (previous && previous === ctx.previousCheckpoint?.result && !counts.updated && checkpoint?.total === rows.length
              && (nextDone < checkpoint.done || (nextDone === checkpoint.done
                && previous.pending === plan.pending && previous.fieldIssues === fieldIssues))) return previous
            const receipt: LegacyEnterprisePullResult = {
              updated: (previous?.updated ?? 0) + counts.updated,
              fieldIssues,
              pending: plan.pending,
              committedAt: new Date().toISOString(),
            }
            await ctx.checkpoint(receipt, tx, { done: nextDone, total: rows.length })
            return receipt
          })
          done = nextDone
        }
        return { result }
      } catch (error) {
        if (error === cancelled || await ctx.cancelled()) return { result, cancelled: true }
        // The runner preserves the last committed checkpoint when it marks this execution failed.
        throw error
      }
    },
    taskCenter: {
      retry: retryLegacyPull,
      async summaries(db, ids, _detail, access) {
        const summaries = new Map<string, TaskSummaryProjection>()
        if (!access.authorized) return summaries
        const [success] = await db.select({ at: max(job.finishedAt) }).from(job)
          .where(and(eq(job.kind, LEGACY_ENTERPRISE_PULL_KIND), eq(job.state, 'done')))
        const rows = await db.select({ id: job.id, initiator: job.initiatedByType, reopenedBy: job.lastReopenedById, state: job.state, result: job.result, error: job.error })
          .from(job).where(inArray(job.id, ids))
        for (const row of rows) {
          const sourceReadFailed = row.state === 'failed' && row.error === sourceReadError
          const sourceTotalUnknown = !row.result && (row.state === 'queued' || sourceReadFailed)
          const retry = access.writable && legacyEnterpriseSourceConfigured() && (row.state === 'failed' || row.state === 'cancelled')
          summaries.set(row.id, {
            legacyPull: { scheduled: row.initiator === 'service', reopened: !!row.reopenedBy, lastSuccessAt: success?.at ?? null },
            capabilities: { cancel: false, retry, retryItemIds: [], reason: retry
              ? '重试会重新读取旧源，保留已提交的更新，只写入有变化的资料。' : '请确认已配置受控旧源。' },
            progress: { unit: '条源记录', ...(sourceTotalUnknown && { total: null }) },
            ...(row.result && { legacyEnterprisePull: JSON.parse(row.result) as LegacyEnterprisePullResult }),
            ...(row.state === 'failed' && { error: sourceReadFailed ? sourceReadError : '同步中断，请核对后重试。' }),
          })
        }
        return summaries
      },
    },
  },
}
