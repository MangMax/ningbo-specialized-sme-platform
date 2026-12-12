import { createError } from 'h3'
import { z } from 'zod'
import { appLog } from '../../../lib/logging'
import { jobLogModule } from '../../../lib/logging/module'
import type { JobExecutionPrincipal } from '../job-contract'
import { postgresJobHandler, type PostgresJobSpec } from '../job-runner-postgres'
import { countActivePostgresJobs, getJob, lockPostgresJobAdmission, reopenJob } from '../job-store-postgres'

export const legacyPullParameters = z.strictObject({
  clientRequestId: z.union([z.uuid(), z.templateLiteral(['schedule:', z.iso.datetime()])]),
})

export function legacyPullAuthorization(sourceConfigured: () => boolean) {
  return {
    scheduleEnabled: sourceConfigured,
    requiresAdminSession: true,
    async validateSubmission() {
      if (!sourceConfigured()) throw createError({ statusCode: 409, message: '此部署尚未配置受控旧源。' })
    },
  }
}

export function legacyPullActor(principal: JobExecutionPrincipal, kind: string) {
  if (principal.type === 'service') {
    return principal.id === `scheduler:${kind}` && principal.via === 'nitro_schedule'
      ? { type: 'agent' as const, id: principal.id } : null
  }
  const admin = principal.reopenedBy ?? principal.initiatedBy
  return admin.type === 'admin' && admin.via === 'session'
    ? { type: 'user' as const, id: `admin:${admin.id}` } : null
}

type Retry = NonNullable<NonNullable<PostgresJobSpec['taskCenter']>['retry']>

export const retryLegacyPull: Retry = async (db, task, context, reopenedBy) => {
  if (reopenedBy.via !== 'session') throw createError({ statusCode: 403 })
  await db.transaction(async tx => {
    await lockPostgresJobAdmission(tx, task.kind)
    const current = await getJob(tx, task.id, true)
    if (!current || current.row.kind !== task.kind || current.row.finishedAt !== task.finishedAt
      || (current.row.state !== 'failed' && current.row.state !== 'cancelled')) throw createError({ statusCode: 409 })
    const { row, claimToken } = current
    await postgresJobHandler(row.kind)?.validateSubmission?.(tx, row.params)
    if (await countActivePostgresJobs(tx, row.kind)) throw createError({ statusCode: 429 })
    const reopened = await reopenJob(tx, row.id, row.kind, { state: current.row.state, claimToken }, row.params, undefined, reopenedBy)
    if (!reopened) throw createError({ statusCode: 409 })
  })
  appLog({
    module: jobLogModule(task.kind), source: 'task', operation: 'job.retry', outcome: 'started',
    taskId: task.id, resourceType: 'admin', resourceId: reopenedBy.id, actor: { type: 'admin', ...reopenedBy },
  }, context)
  return { jobId: task.id, state: 'queued' }
}
