import { createError } from 'h3'
import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import { job } from '../../../../../db/postgresql/job-tables'
import { LEGACY_ENTERPRISE_PULL_KIND, type LegacyEnterprisePullResult } from '../../../lib/legacy-enterprise-pull'
import type { TaskSummaryProjection } from '../../../lib/task-center'
import type { JobSpec } from '../job-contract'
import { updateLegacyEnterpriseDirectory } from '../legacy-enterprise-directory'
import { legacyEnterpriseSourceConfigured, readLegacyEnterpriseSource } from './legacy-enterprise-source'

const parameters = z.strictObject({ clientRequestId: z.uuid() })
const sourceReadError = '无法读取受控旧源，请核对连接配置后重新拉取。'
const cancelled = Symbol('legacy-enterprise-pull-cancelled')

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
      try {
        const result = await ctx.db.transaction(async tx => {
          await checkCancelled()
          const counts = await updateLegacyEnterpriseDirectory(tx, rows, {
            jobId: ctx.jobId, adminId, checkCancelled,
          })
          await checkCancelled()
          const receipt: LegacyEnterprisePullResult = { ...counts, committedAt: new Date().toISOString() }
          await ctx.checkpoint(receipt, tx)
          return receipt
        })
        return { result, progress: { done: rows.length, total: rows.length } }
      } catch (error) {
        if (error === cancelled || await ctx.cancelled()) return { result: null, cancelled: true }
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
          summaries.set(row.id, {
            progress: { unit: '条源记录' },
            ...(row.result && { legacyEnterprisePull: JSON.parse(row.result) as LegacyEnterprisePullResult }),
            ...(row.state === 'failed' && row.error === sourceReadError && { error: sourceReadError }),
          })
        }
        return summaries
      },
    },
  },
}
