import { isDeepStrictEqual } from 'node:util'
import { eq, sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import { authUser } from '../../../../db/postgresql/auth-tables'
import { getAppModules } from '../../../../lib/app-modules'
import { jobSchedules } from '../../../../lib/job-schedules'
import { appLog, logActorFromPrincipal, type LogContext } from '../../lib/logging'
import { jobLogModule } from '../../lib/logging/module'
import { makeProgress, newJobId } from '../../lib/job'
import { getJobSpec, jobSpecs } from './job-spec-registry'
import {
  claimNextPostgresJob, completePostgresJob, createPostgresJob, postgresJobCancellationRequested, recoverPostgresJobs,
  countActivePostgresJobs, findPostgresJobRequest, lockPostgresJobAdmission, queuedPostgresJobIds,
  setPostgresJobProgress, setPostgresJobResult, type PostgresJobSnapshot,
} from './job-store-postgres'
import {
  validateJobInitiator,
  type JobAdminVia, type JobCompletion, type JobDto, type JobExecutionPrincipal,
  type JobInitiator, type JobParseResult, type JobReopener, type JobRow,
} from './job-contract'
import type { TaskSummary, TaskSummaryProjection } from '../../lib/task-center'

export type PostgresJobDb = NodePgDatabase & { $client: Pool }
export type PostgresJobTransaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]
interface SubmitPostgresJobInput {
  kind: string
  params: Record<string, unknown>
  initiator: JobInitiator
  id?: string
  /** Captured IDs only. They are never persisted in params or receipts. */
  logContext?: LogContext
}
type QueuedJob = { id: string; kind: string }
type TrackSubmissions<T> = (remember: (jobs: readonly QueuedJob[]) => void) => Promise<T>

export interface PostgresJobContext {
  readonly db: NodePgDatabase
  readonly jobId: string
  readonly previousCheckpoint?: { result: unknown; progress: JobRow['progress'] }
  readonly filesDir: string
  readonly signal: AbortSignal
  readonly logContext: Readonly<LogContext>
  readonly executionPrincipal: Readonly<JobExecutionPrincipal>
  progress(done: number, total: number): Promise<void>
  checkpoint(result: unknown, transaction?: NodePgDatabase, progress?: { done: number; total: number }): Promise<void>
  cancelled(): Promise<boolean>
  trackSubmissions<T>(run: TrackSubmissions<T>): Promise<T>
}

export interface TaskSummaryAccess {
  authorized: boolean
  writable: boolean
}

export interface PostgresJobSpec {
  /** Static admission checks only. Never read credentials or reserve queue capacity during discovery. */
  submissionBlock?(): { statusCode: number; message: string } | null
  allowBrowserCancel?: boolean
  parse?: (raw: Record<string, unknown>) => JobParseResult
  requiresAdminSession?: boolean
  validateSubmission?(tx: PostgresJobTransaction, params: Record<string, unknown>): Promise<void>
  projectResult?(db: NodePgDatabase, job: JobDto): Promise<unknown>
  taskCenter?: {
    summaries(db: NodePgDatabase, ids: string[], detail: boolean, access: TaskSummaryAccess): Promise<Map<string, TaskSummaryProjection>>
    retry?(db: NodePgDatabase, task: TaskSummary, context: LogContext, reopenedBy: JobReopener): Promise<unknown>
  }
  prepare?(tx: PostgresJobTransaction, params: Record<string, unknown>): Promise<unknown>
  run(ctx: PostgresJobContext, params: Record<string, unknown>, inputSnapshot: unknown): Promise<JobCompletion>
}

export function postgresJobHandler(kind: string) {
  const spec = getJobSpec(kind)
  return spec?.status === 'ready' ? spec.postgres : undefined
}

export function jobSessionBlock(handler: PostgresJobSpec, via: JobAdminVia) {
  return handler.requiresAdminSession && via !== 'session' ? '请从任务中心登录后发起此任务。' : null
}

function admissionError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode })
}

/** Stage with the originating command's read-committed transaction. The runner
 * can only see the job after commit, and polls even without a local wakeup. */
export async function stageJob(tx: PostgresJobTransaction, input: SubmitPostgresJobInput) {
  const spec = getJobSpec(input.kind)
  const handler = postgresJobHandler(input.kind)
  if (!spec || !handler) throw admissionError(501, `任务种类尚未接入 PostgreSQL:${input.kind}`)
  const initiator = validateJobInitiator(input.kind, input.initiator)
  const params = JSON.parse(JSON.stringify(input.params)) as Record<string, unknown>
  if (initiator.type !== 'service' && typeof params.clientRequestId === 'string' && params.clientRequestId.trim().startsWith('schedule:')) {
    throw admissionError(400, 'clientRequestId 不能以 schedule: 开头')
  }
  const denied = initiator.type === 'admin' && jobSessionBlock(handler, initiator.via)
  if (denied) throw admissionError(403, denied)
  if (spec.deduplicateRequest || spec.maxPending) await lockPostgresJobAdmission(tx, input.kind)
  let requestKey: string | undefined
  if (spec.deduplicateRequest) {
    if (typeof params.clientRequestId !== 'string' || !params.clientRequestId.trim()) {
      throw admissionError(400, '任务需要有效的 clientRequestId')
    }
    requestKey = params.clientRequestId
    const existing = await findPostgresJobRequest(tx, input.kind, requestKey)
    if (existing) {
      if (!isDeepStrictEqual(existing.row.params, params)) throw admissionError(409, '请求标识已用于不同参数')
      return { row: existing.row, inserted: false }
    }
  }
  const block = handler.submissionBlock?.()
  if (block) throw admissionError(block.statusCode, block.message)
  await handler.validateSubmission?.(tx, params)
  if (spec.maxPending && await countActivePostgresJobs(tx, input.kind) >= spec.maxPending) {
    throw admissionError(429, '导出执行/排队容量已满，请稍后重试')
  }
  const inputSnapshot = await handler.prepare?.(tx, params)
  const { row } = await createPostgresJob(tx, {
    id: input.id ?? newJobId(), kind: input.kind, params, initiator, requestKey, inputSnapshot,
    progress: { done: 0, total: spec.total?.(params) ?? 1 },
  })
  return { row, inserted: true }
}

type ExecutionAuthorizationResult =
  | { ok: true; principal: Readonly<JobExecutionPrincipal> }
  | { ok: false; errorCode: 'initiator_unknown' | 'initiator_revoked' | 'initiator_invalid'; message: string }

function isAdminVia(value: string | null): value is JobAdminVia {
  return value === 'session' || value === 'api_key'
}

async function isActiveAdmin(connection: Pick<NodePgDatabase, 'select'>, userId: string): Promise<boolean> {
  const [owner] = await connection
    .select({ role: authUser.role, banned: authUser.banned })
    .from(authUser)
    .where(eq(authUser.id, userId))
    .limit(1).for('share')
  return Boolean(owner && owner.role === 'admin' && !owner.banned)
}

async function verifyJobExecutionAuthorization(
  connection: Pick<NodePgDatabase, 'select'>,
  row: JobRow,
): Promise<ExecutionAuthorizationResult> {
  let initiatedBy: JobInitiator | { type: 'unknown' }
  if (row.initiatedByType === 'service') {
    const scheduled = jobSchedules(getAppModules()).some(entry => entry.kind === row.kind)
    if (!scheduled || row.initiatedVia !== 'nitro_schedule' || row.initiatedById !== `scheduler:${row.kind}`) {
      return { ok: false, errorCode: 'initiator_invalid', message: '定时服务任务身份校验失败，已阻止执行' }
    }
    initiatedBy = { type: 'service', id: row.initiatedById, via: row.initiatedVia }
  } else if (row.initiatedByType === 'admin' && row.initiatedById && isAdminVia(row.initiatedVia)) {
    initiatedBy = { type: 'admin', id: row.initiatedById, via: row.initiatedVia }
  } else if (row.initiatedByType === null && row.initiatedById === null && row.initiatedVia === null) {
    initiatedBy = { type: 'unknown' }
  } else {
    return { ok: false, errorCode: 'initiator_invalid', message: '任务发起身份不合法，已阻止执行' }
  }

  const reopenedBy = row.lastReopenedById && isAdminVia(row.lastReopenedVia)
    ? { type: 'admin' as const, id: row.lastReopenedById, via: row.lastReopenedVia }
    : undefined
  const authorizer = reopenedBy ?? initiatedBy
  if (authorizer.type === 'service') return { ok: true, principal: Object.freeze(authorizer) }
  if (authorizer.type === 'unknown') {
    return { ok: false, errorCode: 'initiator_unknown', message: '任务缺少有效发起身份，已拒绝执行（请由管理员显式重试授权）' }
  }
  if (!await isActiveAdmin(connection, authorizer.id)) {
    return { ok: false, errorCode: 'initiator_revoked', message: '任务授权管理员账号已停用或无权限，已阻止执行' }
  }
  const principal: JobExecutionPrincipal = {
    type: 'job_worker', id: `worker:${row.kind}`, via: 'job_runner',
    initiatedBy, ...(reopenedBy && { reopenedBy }),
  }
  return { ok: true, principal: Object.freeze(principal) }
}

const pollIntervalMs = 500
const schedulerLock = [144814, 1] as const

export function createPostgresJobRunner(db: PostgresJobDb, filesDir: string) {
  let inFlight: Promise<void> | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let stopping = false
  let admissionSequence = 0
  const admitted = new Map<string, { context: Readonly<LogContext>; committedAt?: number }>()

  async function runJob(
    connection: NodePgDatabase,
    job: PostgresJobSnapshot,
    executionPrincipal: Readonly<JobExecutionPrincipal>,
    signal: AbortSignal,
  ) {
    const { row, claimToken } = job
    if (!claimToken) throw new Error('缺少 PostgreSQL 任务领取令牌')
    const { id, kind, params } = row
    const admission = admitted.get(id)
    admitted.delete(id)
    const logContext = Object.freeze({
      ...admission?.context, module: jobLogModule(kind), taskId: id,
      actor: logActorFromPrincipal(executionPrincipal),
    })
    const expected = { state: 'running', claimToken } as const
    const finish = async (outcome: Parameters<typeof completePostgresJob>[2], errorCodeOverride?: string) => {
      const finished = await completePostgresJob(connection, job, outcome)
      if (finished) appLog({
        source: 'task', operation: 'task.finished', taskId: id,
        outcome: finished.row.state === 'done' ? 'success' : finished.row.state === 'cancelled' ? 'cancelled' : 'failure',
        counts: finished.row.progress,
        errorCode: finished.row.state === 'failed' ? (errorCodeOverride ?? 'job_failed') : undefined,
      }, logContext)
    }

    let lastProgress = -Infinity
    const ctx: PostgresJobContext = {
      db: connection, jobId: id, filesDir, signal, logContext,
      executionPrincipal,
      ...(job.row.result != null && { previousCheckpoint: { result: job.row.result, progress: job.row.progress } }),
      trackSubmissions: run => trackSubmission(run, logContext),
      async progress(done, total) {
        if (!await setPostgresJobProgress(connection, id, expected, { done, total })) throw new Error('任务领取已失效')
        if (performance.now() - lastProgress >= 1000) {
          lastProgress = performance.now()
          appLog({ source: 'task', operation: 'task.progress', outcome: 'started', taskId: id,
            counts: done === 0 && total === 0 ? { done, total } : makeProgress(done, total) }, logContext)
        }
      },
      async checkpoint(result, transaction = connection, progress) {
        if (!await setPostgresJobResult(transaction, id, expected, result, progress)) throw new Error('任务领取已失效')
      },
      async cancelled() { return signal.aborted || postgresJobCancellationRequested(connection, id, claimToken) },
    }

    appLog({ source: 'task', operation: 'task.started', outcome: 'started', taskId: id }, logContext)
    try {
      const handler = postgresJobHandler(kind)
      if (!handler) throw new Error('任务种类尚未接入 PostgreSQL')
      const completion = await handler.run(ctx, params, job.inputSnapshot)
      if (completion.result === undefined) throw new TypeError('Job completion requires a result')
      await finish({
        state: completion.cancelled ? 'cancelled' : completion.error ? 'failed' : 'done',
        result: completion.result,
        error: completion.error,
        progress: completion.progress,
      })
    } catch (error) {
      if (signal.aborted) throw error
      await finish({ state: 'failed', error: '任务执行失败，请检查执行日志' })
    }
  }

  async function drain() {
    const client = await db.$client.connect()
    const connection = drizzle({ client })
    const abort = new AbortController()
    const onError = (error: Error) => abort.abort(error)
    client.on('error', onError)
    let locked = false
    let discard = false
    try {
      // Both lock calls and all work use the same pinned PostgreSQL session.
      const acquired = await connection.execute<{ locked: boolean }>(sql`
        SELECT pg_try_advisory_lock(${schedulerLock[0]}, ${schedulerLock[1]}) AS locked`)
      locked = acquired.rows[0]!.locked
      if (!locked) return
      for (const row of await recoverPostgresJobs(connection)) {
        appLog({
          module: jobLogModule(row.kind), source: row.identityMissing ? 'auth' : 'task',
          operation: row.identityMissing ? 'task.authorization.denied' : 'task.recovered',
          outcome: row.identityMissing ? 'denied' : 'failure',
          level: row.identityMissing ? 'warn' : 'error',
          taskId: row.id,
          errorCode: row.identityMissing ? 'initiator_unknown' : 'job_interrupted',
        })
      }
      while (!stopping && !abort.signal.aborted) {
        const kinds = jobSpecs().filter(spec => postgresJobHandler(spec.kind)).map(spec => spec.kind)
        const visibleAdmissions = admissionSequence
        const claimed = await claimNextPostgresJob(
          connection,
          kinds,
          verifyJobExecutionAuthorization,
        )
        if (claimed.status === 'empty') {
          // SKIP LOCKED can miss a queued row. A snapshot read distinguishes
          // those rows from jobs cancelled or already handled by another instance.
          const visibleIds = [...admitted].filter(([, entry]) =>
            entry.committedAt !== undefined && entry.committedAt <= visibleAdmissions).map(([id]) => id)
          const queued = await queuedPostgresJobIds(connection, visibleIds)
          for (const id of visibleIds) if (!queued.has(id)) admitted.delete(id)
          return
        }
        if (claimed.status === 'denied') {
          const { row } = claimed.job
          const admission = admitted.get(row.id)
          admitted.delete(row.id)
          const logContext = Object.freeze({ ...admission?.context, module: jobLogModule(row.kind), taskId: row.id })
          appLog({
            source: 'auth', operation: 'task.authorization.denied', outcome: 'denied', level: 'warn',
            taskId: row.id, errorCode: claimed.errorCode,
          }, logContext)
          appLog({
            source: 'task', operation: 'task.finished', taskId: row.id,
            outcome: 'failure',
            counts: row.progress,
            errorCode: claimed.errorCode,
          }, logContext)
          continue
        }
        await runJob(connection, claimed.job, claimed.principal, abort.signal)
      }
    } finally {
      if (locked && !abort.signal.aborted) {
        try {
          await connection.execute(sql`SELECT pg_advisory_unlock(${schedulerLock[0]}, ${schedulerLock[1]})`)
        } catch {
          discard = true
        }
      }
      client.removeListener('error', onError)
      client.release(discard || abort.signal.aborted)
    }
  }

  function wake() {
    if (stopping) return Promise.resolve()
    if (!inFlight) {
      inFlight = drain().finally(() => { inFlight = undefined })
    }
    return inFlight
  }

  function nudge() {
    if (inFlight || stopping) return
    void wake().catch(() => {
      appLog({ source: 'task', operation: 'task.scheduler', outcome: 'failure', errorCode: 'job_scheduler_failed' })
    })
  }

  async function trackSubmission<T>(run: TrackSubmissions<T>, context?: LogContext) {
    let queued: readonly QueuedJob[] = []
    const forget = () => { for (const { id } of queued) admitted.delete(id) }
    try {
      const receipt = await run(jobs => {
        forget()
        queued = jobs
        // Register before commit so a local poll cannot claim first. A retry
        // clears the rolled-back admissions before recording new jobs.
        if (context) for (const { id } of jobs) admitted.set(id, { context: Object.freeze({ ...context }) })
      })
      for (const { id, kind } of queued) {
        const admission = admitted.get(id)
        if (admission) admission.committedAt = ++admissionSequence
        appLog({ module: jobLogModule(kind), source: 'task', operation: 'task.queued', outcome: 'started', taskId: id }, context)
      }
      nudge()
      return receipt
    } catch (error) {
      forget()
      throw error
    }
  }

  return {
    start() {
      if (!timer && !stopping) {
        timer = setInterval(nudge, pollIntervalMs)
        timer.unref()
        nudge()
      }
    },
    wake,
    async stop() {
      stopping = true
      clearInterval(timer)
      try { await inFlight }
      finally { admitted.clear() }
    },
    trackSubmission,
    async submit(input: SubmitPostgresJobInput) {
      return trackSubmission(remember => db.transaction(async tx => {
        const { row, inserted } = await stageJob(tx, input)
        if (inserted) remember([row])
        return row
      }), input.logContext)
    },
  }
}
