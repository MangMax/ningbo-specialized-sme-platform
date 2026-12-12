import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type pg from 'pg'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { closePostgresAuthDb, usePostgresAuthDb } from '../../../db/postgresql/auth-client'
import { closePostgresDirectoryDb, usePostgresDirectoryDb } from '../../../db/postgresql/client'
import { newJobId } from '../../../layers/core/lib/job'
import { applicationLogs, closeApplicationLogging, initializeWorkerLogging } from '../../../layers/core/lib/logging'
import { AUTH_API_KEY_PRESETS } from '../../../layers/core/server/utils/auth-contract'
import { createStandaloneBetterAuth } from '../../../layers/core/server/utils/auth-options'
import { resolveAuthPrincipal } from '../../../layers/core/server/utils/auth-principal'
import {
  jobInitiatorFromAdmin, jobReopenerFromAdmin, type JobExecutionPrincipal,
} from '../../../layers/core/server/utils/job-contract'
import { createPostgresJobRunner, stageJob } from '../../../layers/core/server/utils/job-runner-postgres'
import { registerJob } from '../../../layers/core/server/utils/job-spec-registry'
import { cancelPostgresJob, createPostgresJob, getJob, reopenJob } from '../../../layers/core/server/utils/job-store-postgres'
import { stopJobs } from '../../../layers/core/server/utils/postgres-jobs'
import {
  registerPlatformBatchJob, retryPostgresPlatformBatch,
} from '../../../layers/sme-roster/server/utils/platform-batch-query-postgres'
import {
  differenceSnapshotSpec, initialSnapshot, SNAPSHOT_KIND, snapshotRuntimeOperation,
} from '../../../layers/sme-roster/server/utils/difference-snapshot'
import { dispatchScheduledJob, readScheduledJobs } from '../../../server/scheduling/scheduled-jobs'
import { registerJobSpecs } from '../../../server/utils/job-specs'
import { postgresFixturePool, postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

let dir: string
let pool: pg.Pool
let fixturePool: ReturnType<typeof postgresFixturePool> | undefined
let postgres: Awaited<ReturnType<typeof postgresRuntimeFixture>>
let auth: ReturnType<typeof createStandaloneBetterAuth>

const adminA = { id: 'admin-a', email: 'admin-a@example.com', name: 'Admin A' }
const adminB = { id: 'admin-b', email: 'admin-b@example.com', name: 'Admin B' }

async function seedAdmin(user: { id: string; email: string; name: string }, banned = false) {
  await pool.query(
    `INSERT INTO business.auth_user (id, name, email, email_verified, created_at, updated_at, role, banned)
     VALUES ($1, $2, $3, true, now(), now(), 'admin', $4)
     ON CONFLICT (id) DO UPDATE SET role = 'admin', banned = EXCLUDED.banned`,
    [user.id, user.name, user.email, banned],
  )
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'job-initiator-exec-'))
  postgres = await postgresRuntimeFixture({ dir })
  for (const [key, value] of Object.entries(postgres.env)) vi.stubEnv(key, value)
  vi.stubEnv('NUXT_POSTGRES_AUTH_URL', postgres.url)
  vi.stubEnv('NUXT_DB_READONLY', '0')
  vi.stubEnv('NUXT_ROSTER_EXPORT_DIR', join(dir, 'exports'))
  mkdirSync(join(dir, 'exports'), { recursive: true })
  fixturePool = postgresFixturePool({ connectionString: postgres.url })
  pool = fixturePool.pool
  initializeWorkerLogging()
  registerJobSpecs()
  registerPlatformBatchJob()
  if (!differenceSnapshotSpec.kind) throw new Error('missing spec')
  auth = createStandaloneBetterAuth({ db: usePostgresAuthDb(), secret: 'isolated-job-initiator-test-secret-32chars' })
}, 90_000)

beforeEach(async () => {
  await stopJobs()
  await pool.query('DELETE FROM business.job')
  await pool.query('DELETE FROM business.auth_api_key')
  await seedAdmin(adminA, false)
  await seedAdmin(adminB, false)
})

afterAll(async () => {
  try {
    await stopJobs()
    await closeApplicationLogging()
    await Promise.all([closePostgresDirectoryDb(), closePostgresAuthDb()])
    await fixturePool?.close()
  } finally {
    vi.unstubAllEnvs()
    postgres?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 45_000)

it('enforces explicit initiator, isolates schedule: namespace, and keeps lastScheduledRun service-only', async () => {
  const db = usePostgresDirectoryDb()

  // Direct createPostgresJob without initiator fails closed
  await expect(createPostgresJob(db, {
    id: newJobId(),
    kind: 'roster_export_cleanup',
    params: { clientRequestId: 'manual-no-init' },
    initiator: undefined as unknown as never,
  })).rejects.toThrow(/发起主体/)

  // Manual submission with schedule: prefix is rejected with 400
  await expect(db.transaction(tx => stageJob(tx, {
    kind: 'roster_export_cleanup',
    params: { clientRequestId: 'schedule:2026-12-06T00:00:00.000Z' },
    initiator: { type: 'admin', id: adminA.id, via: 'session' },
  }))).rejects.toMatchObject({ statusCode: 400 })

  // Manual admin submission succeeds with admin initiator and does NOT pollute lastScheduledRun
  const runner = createPostgresJobRunner(db, dir)
  try {
    const manual = await runner.submit({
      kind: 'roster_export_cleanup',
      params: { clientRequestId: 'manual-cleanup-1' },
      initiator: { type: 'admin', id: adminA.id, via: 'session' },
    })
    await runner.wake()
    const manualDone = (await getJob(db, manual.id))!.row
    expect(manualDone).toMatchObject({
      state: 'done',
      initiatedByType: 'admin',
      initiatedById: adminA.id,
      initiatedVia: 'session',
      lastReopenedById: null,
      lastReopenedVia: null,
    })

    await applicationLogs().flush()
    const actor = { type: 'job_worker', id: 'worker:roster_export_cleanup', via: 'job_runner', initiatedByType: 'admin', initiatedById: adminA.id }
    const started = async () => (await applicationLogs().list({ taskId: manual.id, operation: 'task.started' })).rows
    expect(await started()).toMatchObject([{ taskId: manual.id, actor }])
    const completed = (await getJob(db, manual.id))!
    await reopenJob(db, manual.id, manual.kind, { state: 'done', claimToken: completed.claimToken },
      manual.params, undefined, jobReopenerFromAdmin({ id: adminB.id, via: 'session' }))
    await runner.wake()
    await applicationLogs().flush()
    const reopened = (await started()).find(row => row.actor?.reopenedById === adminB.id)
    expect(reopened).toBeDefined()
    expect(await applicationLogs().detail(reopened!.id)).toMatchObject({ taskId: manual.id, actor: { ...actor, reopenedById: adminB.id } })

    const beforeScheduled = await readScheduledJobs(new Date('2026-12-06T12:00:00Z'))
    const cleanupItemBefore = beforeScheduled.items.find(item => item.id === 'roster_export_cleanup')
    expect(cleanupItemBefore?.lastRun).toBeNull()
  } finally {
    await runner.stop()
  }

  // Delete all human admins to prove scheduled service runs without any human auth_user
  await pool.query('DELETE FROM business.auth_user')
  const scheduled = await dispatchScheduledJob('roster_export_cleanup', dir, new Date('2026-12-06T12:00:00Z'))
  expect('jobId' in scheduled && scheduled.jobId).toBeTruthy()
  const scheduledId = (scheduled as { jobId: string }).jobId
  await expect.poll(async () => (await getJob(db, scheduledId))?.row.state).toBe('done')
  const scheduledRow = (await getJob(db, scheduledId))!.row
  expect(scheduledRow).toMatchObject({
    state: 'done',
    initiatedByType: 'service',
    initiatedById: 'scheduler:roster_export_cleanup',
    initiatedVia: 'nitro_schedule',
    lastReopenedById: null,
    lastReopenedVia: null,
  })

  await applicationLogs().flush()
  const serviceLogs = await applicationLogs().list({ taskId: scheduledId, operation: 'task.started' })
  expect(serviceLogs.rows).toMatchObject([{ taskId: scheduledId, actor: { type: 'service', id: 'scheduler:roster_export_cleanup', via: 'nitro_schedule' } }])

  const afterScheduled = await readScheduledJobs(new Date('2026-12-06T12:05:00Z'))
  expect(afterScheduled.items.find(item => item.id === 'roster_export_cleanup')?.lastRun?.id).toBe(scheduledId)
})

it('allows already-queued jobs to complete after revoking a single API key, but blocks queued jobs when the admin account is banned', async () => {
  const db = usePostgresDirectoryDb()
  const executed: Array<{ id: string; principal: JobExecutionPrincipal }> = []
  const kind = 'fixture-key-vs-ban'
  registerJob({
    kind,
    status: 'ready',
    summary: 'Key revoke vs ban test',
    parse: params => ({ ok: true, params }),
    postgres: {
      async run(ctx) {
        executed.push({ id: ctx.jobId, principal: ctx.executionPrincipal })
        return { result: { ok: true } }
      },
    },
  })

  // Issue a real Better Auth API key for adminA
  const created = await auth.api.createApiKey({
    body: {
      userId: adminA.id,
      name: 'queue-test-key',
      prefix: AUTH_API_KEY_PRESETS.rest_automation.prefix,
      permissions: AUTH_API_KEY_PRESETS.rest_automation.permissions,
    },
  })

  // Stage a job with that API key while runner is not yet woken
  const keyJobId = newJobId()
  await db.transaction(tx => stageJob(tx, {
    id: keyJobId,
    kind,
    params: {},
    initiator: { type: 'admin', id: adminA.id, via: 'api_key' },
  }))

  // Revoke the single API key
  await pool.query('UPDATE business.auth_api_key SET enabled = false WHERE id = $1', [created.id])

  // New request with the revoked key is immediately rejected (401)
  const resolvedAfterRevoke = await resolveAuthPrincipal(
    new Headers({ authorization: `Bearer ${created.key}` }),
    auth as unknown as Parameters<typeof resolveAuthPrincipal>[1],
  )
  expect(resolvedAfterRevoke).toMatchObject({ ok: false, status: 401 })

  // Already-admitted queued job still executes when runner wakes
  const runner = createPostgresJobRunner(db, dir)
  try {
    await runner.wake()
    const doneRow = (await getJob(db, keyJobId))!.row
    expect(doneRow.state).toBe('done')
    expect(executed).toEqual([{
      id: keyJobId,
      principal: {
        type: 'job_worker',
        id: `worker:${kind}`,
        via: 'job_runner',
        initiatedBy: { type: 'admin', id: adminA.id, via: 'api_key' },
      },
    }])

    // Now queue a second job for adminA, then ban adminA before runner wakes
    const bannedJobId = newJobId()
    await db.transaction(tx => stageJob(tx, {
      id: bannedJobId,
      kind,
      params: {},
      initiator: { type: 'admin', id: adminA.id, via: 'session' },
    }))
    await pool.query('UPDATE business.auth_user SET banned = true WHERE id = $1', [adminA.id])

    await runner.wake()
    const blockedRow = (await getJob(db, bannedJobId))!.row
    expect(blockedRow.state).toBe('failed')
    expect(blockedRow.startedAt).toBeNull()
    expect(blockedRow.result).toBeNull()
    expect(blockedRow.error).toContain('停用')
    expect(executed.map(e => e.id)).not.toContain(bannedJobId)

    await applicationLogs().flush()
    const deniedLogs = (await applicationLogs().list({ taskId: bannedJobId, source: 'auth' })).rows
    expect(deniedLogs.some(r => r.operation === 'task.authorization.denied' && r.errorCode === 'initiator_revoked')).toBe(true)
  } finally {
    await runner.stop()
  }
})

it('blocks historical NULL-initiator rows during both recovery and claim without running protected handlers', async () => {
  const db = usePostgresDirectoryDb()
  const executed: string[] = []
  const kind = 'fixture-historical-unknown'
  registerJob({
    kind,
    status: 'ready',
    summary: 'Historical unknown test',
    parse: params => ({ ok: true, params }),
    postgres: {
      async run(ctx) {
        executed.push(ctx.jobId)
        return { result: { ran: true } }
      },
    },
  })

  const histRunningId = newJobId()
  const histQueuedId = newJobId()
  await pool.query(
    `INSERT INTO business.job (id, kind, params, state, created_at)
     VALUES
       ($1, $3, '{}', 'running', '2026-01-01T00:00:00Z'),
       ($2, $3, '{}', 'queued',  '2026-01-01T00:00:01Z')`,
    [histRunningId, histQueuedId, kind],
  )

  const runner = createPostgresJobRunner(db, dir)
  try {
    await runner.wake()
    const runningAfter = (await getJob(db, histRunningId))!.row
    const queuedAfter = (await getJob(db, histQueuedId))!.row
    expect(runningAfter.state).toBe('failed')
    expect(queuedAfter.state).toBe('failed')
    expect(queuedAfter.startedAt).toBeNull()
    expect(executed).toEqual([])

    await applicationLogs().flush()
    for (const id of [histRunningId, histQueuedId]) {
      const logs = (await applicationLogs().list({ taskId: id, source: 'auth' })).rows
      expect(logs.some(r => r.operation === 'task.authorization.denied' && r.errorCode === 'initiator_unknown')).toBe(true)
    }
  } finally {
    await runner.stop()
  }
})

it('supports in-place reopen on platform-query-batch and difference-snapshot preserving initiated_by_* and checkpoints, and audits cancel', async () => {
  const db = usePostgresDirectoryDb()
  await pool.query(
    `INSERT INTO business.service_credential (key, value, updated_at)
     VALUES ('sme-roster.miitCookie', 'sid=synthetic-reopen-cookie', '2026-12-06T00:00:00Z')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
  )

  // 1. Historical NULL-initiator failed platform-query-batch reopened in-place by adminB
  const batchId = newJobId()
  const itemId = newJobId()
  const batchParams = {
    items: [{ itemId, query: { source: 'queryList', name: '合成企业', pageSize: 10, startPage: 1, maxRequests: 1, maxRows: 10, maxDurationMs: 10000 } }],
    limits: { maxRequests: 5, maxRows: 50, maxDurationMs: 30000, maxResultBytes: 1024 * 1024 },
  }
  const priorCheckpoint = {
    attempt: 1,
    completeness: 'partial',
    items: [{ itemId, status: 'failed', completeness: 'partial', segments: [], unfinished: [{ source: 'queryList', rdjb: null, page: 1 }] }],
    usage: { requests: 1, rows: 0 },
    limits: batchParams.limits,
  }
  await pool.query(
    `INSERT INTO business.job (id, kind, params, state, result, created_at, finished_at)
     VALUES ($1, 'platform-query-batch', $2, 'failed', $3, '2026-01-01T00:00:00Z', '2026-01-01T00:01:00Z')`,
    [batchId, JSON.stringify(batchParams), JSON.stringify(priorCheckpoint)],
  )

  const receipt = await retryPostgresPlatformBatch(
    db,
    { batchId, itemIds: [itemId] },
    { requestId: 'req-batch-retry' },
    jobReopenerFromAdmin({ id: adminB.id, via: 'session' }),
  )
  expect(receipt).toEqual({ batchId, itemIds: [itemId], state: 'queued' })

  const reopenedBatch = (await getJob(db, batchId))!.row
  expect(reopenedBatch).toMatchObject({
    id: batchId,
    state: 'queued',
    initiatedByType: null,
    initiatedById: null,
    initiatedVia: null,
    lastReopenedById: adminB.id,
    lastReopenedVia: 'session',
    result: priorCheckpoint,
  })

  // Cancel preserves initiated_by_* and last_reopened_by_* and writes job.cancel audit
  const cancelRes = await cancelPostgresJob(db, batchId, { requestId: 'req-cancel' }, { id: adminA.id, via: 'api_key' })
  expect(cancelRes).toMatchObject({ cancelled: true })
  const cancelledBatch = (await getJob(db, batchId))!.row
  expect(cancelledBatch).toMatchObject({
    state: 'cancelled',
    initiatedByType: null,
    initiatedById: null,
    initiatedVia: null,
    lastReopenedById: adminB.id,
    lastReopenedVia: 'session',
  })

  // 2. difference-snapshot in-place retry preserves original initiated_by_* (adminA) and updates last_reopened_by_* (adminB)
  const snapId = newJobId()
  const backupPath = join(dir, 'fake-snapshot.dump')
  writeFileSync(backupPath, 'synthetic-backup-bytes')
  const sha256 = createHash('sha256').update('synthetic-backup-bytes').digest('hex')
  const snapResult = initialSnapshot(snapId, [])
  await pool.query(
    `INSERT INTO business.job (
       id, kind, params, state, result, created_at, finished_at,
       initiated_by_type, initiated_by_id, initiated_via
     )
     VALUES ($1, $2, $3, 'failed', $4, '2026-12-06T00:00:00Z', '2026-12-06T00:01:00Z', 'admin', $5, 'api_key')`,
    [
      snapId,
      SNAPSHOT_KIND,
      JSON.stringify({ clientRequestId: 'snap-1', snapshotAt: '2026-12-06T00:00:00Z', backup: { path: backupPath, sha256 } }),
      JSON.stringify(snapResult),
      adminA.id,
    ],
  )

  // Reject schedule: clientRequestId on difference-snapshot create
  await expect(snapshotRuntimeOperation(
    dir,
    { action: 'create', clientRequestId: 'schedule:2026-12-06T00:00:00Z' },
    { id: adminA.id, via: 'session' },
  )).rejects.toMatchObject({ statusCode: 400 })

  // Ban adminA (original initiator), reopen via active adminB -> allowed to reopen and keeps adminA as initiated_by_*
  await pool.query('UPDATE business.auth_user SET banned = true WHERE id = $1', [adminA.id])
  const reopenedSnap = await snapshotRuntimeOperation(
    dir,
    { action: 'retry', jobId: snapId },
    { id: adminB.id, via: 'session' },
    { requestId: 'req-snap-retry' },
  )
  expect(reopenedSnap).toMatchObject({
    id: snapId,
    initiatedByType: 'admin',
    initiatedById: adminA.id,
    initiatedVia: 'api_key',
    lastReopenedById: adminB.id,
    lastReopenedVia: 'session',
  })

  await applicationLogs().flush()
  const batchLogs = (await applicationLogs().list({ taskId: batchId })).rows
  expect(batchLogs.some(r => r.source === 'task' && r.operation === 'platform.batch.retry' && r.resourceId === adminB.id)).toBe(true)
  expect(batchLogs.some(r => r.source === 'task' && r.operation === 'job.cancel' && r.resourceId === adminA.id)).toBe(true)
  const snapLogs = (await applicationLogs().list({ taskId: snapId })).rows
  expect(snapLogs.some(r => r.source === 'task' && r.operation === 'difference.snapshot.retry' && r.resourceId === adminB.id)).toBe(true)

  // Reopen with banned adminB before execution blocks execution
  const runner = createPostgresJobRunner(db, dir)
  try {
    await stopJobs()
    const blockedReopenId = newJobId()
    await pool.query(
      `INSERT INTO business.job (
         id, kind, params, state, created_at,
         initiated_by_type, initiated_by_id, initiated_via,
         last_reopened_by_id, last_reopened_via
       )
       VALUES ($1, 'roster_export_cleanup', '{"clientRequestId":"reopen-banned"}', 'queued', '2026-12-06T00:00:00Z',
               'admin', $2, 'session', $3, 'api_key')`,
      [blockedReopenId, adminA.id, adminB.id],
    )
    await pool.query('UPDATE business.auth_user SET banned = true WHERE id = $1', [adminB.id])
    await runner.wake()
    const blocked = (await getJob(db, blockedReopenId))!.row
    expect(blocked.state).toBe('failed')
    expect(blocked.error).toContain('停用')
    await applicationLogs().flush()
    const { rows } = await applicationLogs().list({ taskId: blockedReopenId, source: 'auth' })
    expect(rows).toMatchObject([{ operation: 'task.authorization.denied', outcome: 'denied', errorCode: 'initiator_revoked' }])
  } finally {
    await runner.stop()
  }

  // Silence unused import check for jobInitiatorFromAdmin
  expect(jobInitiatorFromAdmin({ id: adminA.id, via: 'session' })).toEqual({ type: 'admin', id: adminA.id, via: 'session' })
})

it('skips unavailable pulls and reopens a failed scheduled pull under the retrying administrator', async () => {
  const source = await import('../../../layers/core/server/utils/jobs/legacy-enterprise-source')
  const { legacyEnterprisePullSpec: spec } = await import('../../../layers/core/server/utils/jobs/legacy-enterprise-pull')
  const { readPostgresTaskCenterEntry } = await import('../../../layers/core/server/utils/task-center-postgres')
  const db = usePostgresDirectoryDb()
  const kind = spec.kind
  const at = new Date('2026-12-08T10:00:00Z')
  const dispatch = () => dispatchScheduledJob(kind, dir, at)
  const read = (id: string, via: 'api_key' | 'session' = 'session') =>
    readPostgresTaskCenterEntry(db, id, { canRead: true, canWrite: true, deploymentWritable: true, via })
  const originalUser = process.env.LEGACY_ENTERPRISE_MYSQL_USER
  const originalSocket = process.env.LEGACY_ENTERPRISE_MYSQL_SOCKET
  const reader = vi.spyOn(source, 'readLegacyEnterpriseSource')
  try {
    vi.stubEnv('LEGACY_ENTERPRISE_MYSQL_USER', '')
    expect(await dispatch()).toEqual({ skipped: true })
    expect((await readScheduledJobs(at)).items.find(item => item.id === kind)?.nextRunAt).toBeNull()
    vi.stubEnv('LEGACY_ENTERPRISE_MYSQL_USER', 'fixture')
    vi.stubEnv('LEGACY_ENTERPRISE_MYSQL_SOCKET', join(dir, 'fixture.sock'))
    vi.stubEnv('NUXT_DB_READONLY', '1')
    expect(await dispatch()).toEqual({ skipped: true })
    expect((await pool.query('SELECT id FROM business.job')).rows).toEqual([])
    vi.stubEnv('NUXT_DB_READONLY', '0')
    const rows = Array.from({ length: 251 }, (_, i) => {
      const prefix = '91330299' + String(i).padStart(9, '0')
      const weights = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28]
      const checksum = [...prefix].reduce((sum, c, index) => sum + Number(c) * weights[index]!, 0)
      const credit_code = prefix + '0123456789ABCDEFGHJKLMNPQRTUWXY'[(31 - checksum % 31) % 31]
      return { credit_code, enterprise_name: '同步新名' + i, county: null, region: null, industry_code: null, registered_place: null }
    })
    reader.mockResolvedValue(rows)
    await pool.query(`INSERT INTO business.enterprise (name,name_norm,uscc_norm)
      SELECT '同步原名'||i,'同步原名'||i,code FROM unnest($1::text[]) WITH ORDINALITY AS t(code,i)`, [rows.map(row => row.credit_code)])
    await pool.query("ALTER TABLE business.enterprise ADD CONSTRAINT synthetic_failure CHECK (name <> '同步新名250')")
    const [first, duplicate] = await Promise.all([dispatch(), dispatch()])
    expect(first).toEqual(duplicate)
    const id = first.jobId!
    const lastRun = async () => (await readScheduledJobs(at)).items.find(item => item.id === kind)?.lastRun
    await expect.poll(() => read(id), { timeout: 5000 }).toMatchObject({
      state: 'failed', progress: { done: 250, total: 251 }, legacyEnterprisePull: { updated: 250 },
      legacyPull: { scheduled: true, lastSuccessAt: null }, capabilities: { retry: true },
    })
    const retry = spec.postgres!.taskCenter!.retry!
    expect.soft(await lastRun()).toMatchObject({ id, status: 'failed', reopened: false })
    const failed = (await read(id))!
    expect((await read(id, 'api_key'))?.capabilities.retry).toBe(false)
    await expect(retry(db, failed, {}, { id: adminA.id, via: 'api_key' })).rejects.toMatchObject({ statusCode: 403 })
    reader.mockRejectedValueOnce(new Error('source offline'))
    const admin = { id: adminB.id, via: 'session' } as const
    await retry(db, failed, {}, admin)
    await expect.poll(() => read(id), { timeout: 5000 }).toMatchObject({
      state: 'failed', progress: { done: 250, total: 251 }, legacyEnterprisePull: { updated: 250 },
      legacyPull: { reopened: true, lastSuccessAt: null },
    })
    await pool.query('ALTER TABLE business.enterprise DROP CONSTRAINT synthetic_failure')
    expect.soft(await lastRun()).toMatchObject({ id, status: 'failed', reopened: true })
    await retry(db, (await read(id))!, {}, admin)
    await expect.poll(() => read(id), { timeout: 5000 }).toMatchObject({
      state: 'done', progress: { done: 251, total: 251 }, legacyEnterprisePull: { updated: 251 },
      legacyPull: { lastSuccessAt: expect.any(String) }, capabilities: { retry: false },
    })
    expect((await getJob(db, id))?.row).toMatchObject({ initiatedById: 'scheduler:legacy-enterprise-pull', lastReopenedById: adminB.id })
    expect((await pool.query('SELECT actor::json->>\'id\' AS id, count(*)::int AS n FROM business.enterprise_profile_audit GROUP BY 1 ORDER BY 1')).rows)
      .toEqual([{ id: 'admin:admin-b', n: 1 }, { id: 'scheduler:legacy-enterprise-pull', n: 250 }])
    await expect(retry(db, failed, {}, admin)).rejects.toMatchObject({ statusCode: 409 })
    await applicationLogs().flush()
    const audit = await applicationLogs().list({ taskId: id, source: 'task', operation: 'job.retry' })
    expect(audit.rows).toHaveLength(2)
    for (const row of audit.rows) expect(row.actor).toEqual({ type: 'admin', ...admin })
    const starts = await applicationLogs().list({ taskId: id, operation: 'task.started' })
    const retries = starts.rows.filter(row => row.actor?.type === 'job_worker')
    expect(retries).toHaveLength(2)
    for (const row of retries) expect.soft(row.actor).toEqual({
      type: 'job_worker', id: 'worker:legacy-enterprise-pull', via: 'job_runner',
      initiatedByType: 'service', initiatedById: 'scheduler:legacy-enterprise-pull', reopenedById: adminB.id,
    })
    expect(await lastRun()).toMatchObject({ id, status: 'done', reopened: true })
  } finally {
    reader.mockRestore()
    vi.stubEnv('NUXT_DB_READONLY', '0')
    vi.stubEnv('LEGACY_ENTERPRISE_MYSQL_USER', originalUser)
    vi.stubEnv('LEGACY_ENTERPRISE_MYSQL_SOCKET', originalSocket)
  }
})
