import { and, inArray, isNotNull } from 'drizzle-orm'
import { enterpriseDirectory } from '../../../../db/postgresql/enterprise-tables'
import { job } from '../../../../db/postgresql/job-tables'
import type { TaskSummaryProjection } from '../../../core/lib/task-center'
import {
  legacyEnterpriseSourceConfigured, legacyEnterpriseUscc, legacyPullActor, legacyPullAuthorization, legacyPullParameters,
  lockReviewedEnterpriseBatch, planLegacyEnterpriseDirectory, retryLegacyPull, withLegacyEnterpriseSource, type JobSpec,
} from '../../../core/server/public'
import { appendObservations, indicatorOwners, indicatorSourceColumns, type IndicatorSourceRow } from './source-observations'

type PullResult = { observations: number; pending: number; removed: number }

const kind = 'legacy-indicator-pull'
const sourceReadError = '无法读取受控旧源的年度指标，请核对连接与字段后重试。'
const projection = indicatorSourceColumns.map(column => '`' + column + '`').join(', ')
const batchSize = 250

export const legacyIndicatorPullSpec: JobSpec = {
  kind, status: 'ready', summary: '从受控只读旧源同步年度指标观察，保留本地材料及采用决定。',
  paramsHint: '{ clientRequestId: UUID }', maxPending: 1, deduplicateRequest: true,
  total: () => 0,
  parse(raw) {
    const parsed = legacyPullParameters.safeParse(raw)
    return parsed.success ? { ok: true, params: parsed.data } : { ok: false, message: '请提供本次拉取的请求标识。' }
  },
  postgres: {
    ...legacyPullAuthorization(legacyEnterpriseSourceConfigured),
    async run(ctx) {
      const previous = ctx.previousCheckpoint?.progress
      let result = (ctx.previousCheckpoint?.result ?? null) as PullResult | null
      if (!legacyPullActor(ctx.executionPrincipal, kind)) return { result, error: '缺少同步授权。' }
      if (await ctx.cancelled()) return { result, cancelled: true }
      let rows
      try {
        rows = await withLegacyEnterpriseSource(ctx.signal, query => query<IndicatorSourceRow>(
          `SELECT /*+ MAX_EXECUTION_TIME(25000) */ id, credit_code, ${projection} FROM enterprise_zjtx_summary ORDER BY id`))
      } catch {
        if (await ctx.cancelled()) return { result, cancelled: true }
        return { result, error: sourceReadError }
      }
      if (!result) await ctx.progress(0, rows.length)
      const plan = await ctx.db.transaction(async tx => {
        const plan = await planLegacyEnterpriseDirectory(tx, rows)
        const owners = await indicatorOwners(tx)
        for (const [id, group] of plan.matches) {
          const verified = group.filter(row => !owners.has(row.id) || owners.get(row.id) === legacyEnterpriseUscc(row.credit_code).code)
          plan.pending += group.length - verified.length
          if (verified.length) plan.matches.set(id, verified)
          else plan.matches.delete(id)
        }
        return plan
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
      const entries = [...plan.matches].sort(([a], [b]) => a - b)
      let done = plan.pending
      let observations = result?.observations ?? 0
      let removedCount = 0
      for (let start = 0; start < entries.length; start += batchSize) {
        if (await ctx.cancelled()) return { result, cancelled: true }
        const batch = entries.slice(start, start + batchSize)
        const ids = batch.map(([id]) => id)
        done += batch.reduce((n, [, group]) => n + group.length, 0)
        const receipt = await ctx.db.transaction(async tx => {
          await lockReviewedEnterpriseBatch(tx, ids, [])
          const current = (await planLegacyEnterpriseDirectory(tx, batch.flatMap(([, group]) => group))).matches
          for (const [id, group] of batch) {
            const matched = current.get(id)
            if (matched?.length !== group.length || group.some((row, i) => row !== matched[i])) {
              throw new Error('同步期间企业身份已变更，请重新拉取。')
            }
          }
          const removed = await tx.select({ id: enterpriseDirectory.enterpriseId }).from(enterpriseDirectory)
            .where(and(inArray(enterpriseDirectory.enterpriseId, ids), isNotNull(enterpriseDirectory.removedReason)))
          const active = batch.filter(([id]) => !removed.some(row => row.id === id))
          const added = await appendObservations(tx, active)
          observations += added
          removedCount += removed.length
          const receipt = { observations, pending: plan.pending, removed: removedCount }
          // A replay of previously committed rows must not move the checkpoint backwards.
          if (previous?.total === rows.length && done < previous.done && !added) return
          await ctx.checkpoint(receipt, tx, { done, total: rows.length })
          return receipt
        })
        if (receipt) result = receipt
      }
      return { result: { observations, pending: plan.pending, removed: removedCount }, progress: { done, total: rows.length } }
    },
    taskCenter: {
      retry: retryLegacyPull,
      async summaries(db, ids, _detail, access) {
        const summaries = new Map<string, TaskSummaryProjection>()
        if (!access.authorized) return summaries
        const rows = await db.select({ id: job.id, state: job.state, result: job.result, error: job.error })
          .from(job).where(inArray(job.id, ids))
        for (const row of rows) {
          const result = row.result && JSON.parse(row.result)
          const retry = access.writable && ['failed', 'cancelled'].includes(row.state) && legacyEnterpriseSourceConfigured()
          summaries.set(row.id, {
            progress: { unit: '条源记录', ...(!result && (row.state === 'queued' || row.error === sourceReadError) && { total: null }),
              ...(result && { stage:
              `新增观察 ${result.observations} 项，身份待核 ${result.pending} 条，跳过已移出企业 ${result.removed} 家` }) },
            capabilities: { retry, retryItemIds: [], cancel: false, reason: retry ? '重新读取旧源并补齐变更。' : '' },
            links: [{ label: '查看年度指标', to: '/economic-indicators' }],
            ...(row.error === sourceReadError && { error: sourceReadError }),
          })
        }
        return summaries
      },
    },
  },
}
