import { Cron } from 'croner'
import { and, desc, eq } from 'drizzle-orm'
import { job as pgJob } from '../../db/postgresql/job-tables'
import { getAppModules } from '../../lib/app-modules'
import { jobSchedules } from '../../lib/job-schedules'
import { scheduledJobInitiator } from '../../layers/core/server/utils/job-contract'
import { getJobSpec } from '../../layers/core/server/utils/job-spec-registry'
import { jobsEnabled, startJobs, useJobsDb } from '../../layers/core/server/utils/postgres-jobs'

export async function dispatchScheduledJob(kind: string, filesDir: string, now = new Date()) {
  if (!jobsEnabled()) return { skipped: true }
  const schedule = jobSchedules(getAppModules()).find(job => job.kind === kind)
  const spec = getJobSpec(kind)
  if (!schedule || !spec) throw new Error(`定时任务未正确登记：${kind}`)
  if (spec.postgres?.submissionBlock?.()) return { skipped: true }
  // Croner's backwards search excludes the reference second, including an exact tick.
  const reference = new Date(Math.floor(now.getTime() / 1000) * 1000 + 1000)
  const [slot] = new Cron(schedule.cron, { paused: true }).previousRuns(1, reference)
  if (!slot) return { skipped: true }
  const parse = spec.postgres?.parse || spec.parse
  const parsed = parse({ clientRequestId: `schedule:${slot.toISOString()}` })
  if (!parsed.ok) throw new Error(parsed.message)
  const input = { kind, params: parsed.params, initiator: scheduledJobInitiator(kind) }
  const runtime = startJobs(filesDir)
  if (!runtime) throw new Error('PostgreSQL 任务执行器不可用')
  try {
    return { jobId: (await runtime.runner.submit(input)).id }
  } catch (error) {
    if ((error as { statusCode?: number }).statusCode === 429) return { skipped: true }
    throw error
  }
}

async function lastScheduledRun(kind: string, postgres: ReturnType<typeof useJobsDb>) {
  const [row] = await postgres.select({
    id: pgJob.id, status: pgJob.state, createdAt: pgJob.createdAt, finishedAt: pgJob.finishedAt,
    lastReopenedById: pgJob.lastReopenedById,
  })
    .from(pgJob)
    .where(and(
      eq(pgJob.kind, kind),
      eq(pgJob.initiatedByType, 'service'),
      eq(pgJob.initiatedVia, 'nitro_schedule'),
    ))
    .orderBy(desc(pgJob.createdAt), desc(pgJob.id)).limit(1)
  return row
}

export async function readScheduledJobs(now = new Date()) {
  const enabled = jobsEnabled()
  const postgres = useJobsDb()
  const items = await Promise.all(jobSchedules(getAppModules()).map(async job => {
    const row = await lastScheduledRun(job.kind, postgres)
    return {
      id: job.kind, label: job.label, frequency: job.frequency,
      nextRunAt: enabled && !getJobSpec(job.kind)?.postgres?.submissionBlock?.()
        ? new Cron(job.cron, { paused: true }).nextRun(now)?.getTime() ?? null : null,
      lastRun: row ? { id: row.id, status: row.status, reopened: row.lastReopenedById !== null, createdAt: Date.parse(row.createdAt),
        finishedAt: row.finishedAt ? Date.parse(row.finishedAt) : null } : null,
    }
  }))
  return { enabled, items }
}
