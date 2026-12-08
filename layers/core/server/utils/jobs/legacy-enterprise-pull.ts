import { createError } from 'h3'
import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import { job } from '../../../../../db/postgresql/job-tables'
import { LEGACY_ENTERPRISE_PULL_KIND, type LegacyEnterprisePullResult } from '../../../lib/legacy-enterprise-pull'
import type { TaskSummaryProjection } from '../../../lib/task-center'
import type { JobSpec } from '../job-contract'
import { planLegacyEnterpriseDirectory, updateLegacyEnterpriseDirectoryBatch } from '../legacy-enterprise-directory'
import { legacyEnterpriseSourceConfigured, readLegacyEnterpriseSource } from './legacy-enterprise-source'

const parameters = z.strictObject({ clientRequestId: z.uuid() })
const sourceReadError = '无法读取受控旧源，请核对连接配置后重新拉取。'
const cancelled = Symbol('legacy-enterprise-pull-cancelled')
// A renamed enterprise can hold two name advisory locks. Bound them per transaction.
const enterpriseBatchSize = 250

export const legacyEnterprisePullSpec: JobSpec = {
  kind: LEGACY_ENTERPRISE_PULL_KIND,
  status: 'ready',
  summary: '由登录管理员从受控只读旧源同步已核准企业基本资料。',
  paramsHint: '{ clientRequestId: UUID }',
  maxPending: 1,
  deduplicateRequest: true,
  total: () => 0,
  parse(raw) {
    const parsed = parameters.safeParse(raw)
    return parsed.success ? { ok: true, params: parsed.data } : { ok: false, message: '请提供本次拉取的请求标识。' }
  },
  postgres: {
    authorizeSubmission(initiator) {
      if (initiator.type !== 'admin' || initiator.via !== 'session') {
        throw createError({ statusCode: 403, message: '请从任务中心登录后发起旧源同步。' })
      }
    },
    async validateSubmission() {
      if (!legacyEnterpriseSourceConfigured()) throw createError({ statusCode: 409, message: '此部署尚未配置受控旧源。' })
    },
    async run(ctx) {
      const principal = ctx.executionPrincipal
      if (principal.type !== 'job_worker' || principal.initiatedBy.type !== 'admin' || principal.initiatedBy.via !== 'session') {
        return { result: null, error: '缺少登录管理员的同步授权。' }
      }
      const adminId = principal.initiatedBy.id
      if (await ctx.cancelled()) return { result: null, cancelled: true }
      let rows
      try {
        if (!legacyEnterpriseSourceConfigured()) throw new Error('Source is not configured')
        rows = await readLegacyEnterpriseSource(ctx.signal)
      } catch {
        if (await ctx.cancelled()) return { result: null, cancelled: true }
        return { result: null, error: sourceReadError }
      }
      await ctx.progress(0, rows.length)
      const checkCancelled = async () => {
        if (await ctx.cancelled()) throw cancelled
      }
      let result: LegacyEnterprisePullResult | null = null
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
          const previous = result
          result = await ctx.db.transaction(async tx => {
            const counts = batch.length
              ? await updateLegacyEnterpriseDirectoryBatch(tx, rows, batch, { jobId: ctx.jobId, adminId })
              : { updated: 0, fieldIssues: 0 }
            await checkCancelled()
            const receipt: LegacyEnterprisePullResult = {
              updated: (previous?.updated ?? 0) + counts.updated,
              fieldIssues: (previous?.fieldIssues ?? 0) + counts.fieldIssues,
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
      async summaries(db, ids, _detail, access) {
        const summaries = new Map<string, TaskSummaryProjection>()
        if (!access.authorized) return summaries
        const rows = await db.select({ id: job.id, state: job.state, result: job.result, error: job.error })
          .from(job).where(inArray(job.id, ids))
        for (const row of rows) {
          const sourceReadFailed = row.state === 'failed' && row.error === sourceReadError
          const sourceTotalUnknown = !row.result && (row.state === 'queued' || sourceReadFailed)
          summaries.set(row.id, {
            progress: { unit: '条源记录', ...(sourceTotalUnknown && { total: null }) },
            ...(row.result && { legacyEnterprisePull: JSON.parse(row.result) as LegacyEnterprisePullResult }),
            ...(sourceReadFailed && { error: sourceReadError }),
          })
        }
        return summaries
      },
    },
  },
}
