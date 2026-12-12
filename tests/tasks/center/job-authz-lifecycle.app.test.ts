import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import ExcelJS from 'exceljs'
import type pg from 'pg'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { newJobId } from '../../../layers/core/lib/job'
import { AUTH_API_KEY_PRESETS } from '../../../layers/core/server/utils/auth-contract'
import { defaultKeyHasher } from '@better-auth/api-key'
import { hashPassword } from 'better-auth/crypto'
import { registerFixtureAdmin, signInFixtureAdmin } from '../../support/admin-auth'
import { reserveLoopbackPort, spawnCompiledApp, stopOwnedChild, waitForHttp } from '../../support/owned-process.mjs'
import { postgresFixturePool, postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')
const dir = mkdtempSync(join(tmpdir(), 'job-authz-lifecycle-'))
const exportDir = join(dir, 'exports')

let fixturePool: ReturnType<typeof postgresFixturePool> | undefined
let postgres: Awaited<ReturnType<typeof postgresRuntimeFixture>>
let pool: pg.Pool
let rwBase = ''
let roBase = ''
let stopRw: (() => Promise<void>) | undefined
let stopRo: (() => Promise<void>) | undefined

const restAutoKey = 'nbrest_auto_952_test_key_0000000001'
const restReadKey = 'nbrest_read_952_test_key_0000000002'
const mcpKey = 'nbmcp_only_952_test_key_0000000003'
const logsReadKey = 'nblogs_read_952_test_key_0000000004'
const revocableKey = 'nbrest_revoke_952_test_key_000005'

async function insertApiKey(id: string, rawKey: string, preset: keyof typeof AUTH_API_KEY_PRESETS, ownerId = 'fixture-admin-u1') {
  const hash = await defaultKeyHasher(rawKey)
  await pool.query(
    `INSERT INTO business.auth_api_key (
       id, config_id, name, start, reference_id, prefix, key,
       enabled, rate_limit_enabled, rate_limit_time_window, rate_limit_max, request_count,
       created_at, updated_at, permissions
     )
     VALUES ($1, 'default', $1, $2, $6, $3, $4, true, false, 60000, 60000, 0, now(), now(), $5)`,
    [
      id,
      rawKey.slice(0, 8),
      AUTH_API_KEY_PRESETS[preset].prefix,
      hash,
      JSON.stringify(AUTH_API_KEY_PRESETS[preset].permissions),
      ownerId,
    ],
  )
}

async function startApp(readonly: boolean) {
  const port = await reserveLoopbackPort()
  const baseUrl = `http://127.0.0.1:${port}`
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...postgres.env,
    NUXT_POSTGRES_AUTH_URL: postgres.url,
    NUXT_PUBLIC_SITE_URL: baseUrl,
    NUXT_BETTER_AUTH_SECRET: 'compiled-app-952-test-secret-at-least-32-chars',
    NUXT_ROSTER_EXPORT_DIR: exportDir,
    NUXT_DB_READONLY: readonly ? '1' : '0',
    NUXT_FILES_DIR: join(dir, 'files'),
    NUXT_INCOMING_DIR: join(dir, 'incoming'),
  }
  const child = spawnCompiledApp(port, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { output = (output + chunk).slice(-6000) })
  }
  try {
    await waitForHttp(`${baseUrl}/api/health`, { child, timeoutMs: 60_000 })
  } catch (error) {
    await stopOwnedChild(child)
    throw new Error(`${String(error)}\n${output}`)
  }
  return { baseUrl, stop: () => stopOwnedChild(child) }
}

async function waitForTerminal(baseUrl: string, jobId: string, headers: Record<string, string>) {
  for (let i = 0; i < 400; i++) {
    const res = await fetch(`${baseUrl}/api/jobs/${jobId}`, { headers })
    expect(res.status).toBe(200)
    const body = await res.json()
    if (['done', 'failed', 'cancelled'].includes(body.state)) return body
    await new Promise(resolve => setTimeout(resolve, 40))
  }
  throw new Error(`Job ${jobId} did not settle`)
}

let leadVersionId = 0

beforeAll(async () => {
  postgres = await postgresRuntimeFixture({ dir })
  fixturePool = postgresFixturePool({ connectionString: postgres.url })
  pool = fixturePool.pool
  await registerFixtureAdmin(pool, restAutoKey)
  await insertApiKey('key-rest-read-952', restReadKey, 'rest_readonly')
  await insertApiKey('key-mcp-only-952', mcpKey, 'mcp_ingestion')
  await insertApiKey('key-logs-read-952', logsReadKey, 'ops_logs_read')
  await insertApiKey('key-revocable-952', revocableKey, 'rest_readonly')

  // Seed enterprise + published little_giant award for current-roster-export
  const { rows: [ent] } = await pool.query(
    `INSERT INTO business.enterprise (name, name_norm, uscc_norm, city)
     VALUES ('测试智造有限公司', '测试智造有限公司', '91330200MA20952001', '宁波市')
     RETURNING id`,
  )
  const { rows: [rec] } = await pool.query(
    `INSERT INTO business.record (enterprise_id, source, title_code, name_raw)
     VALUES ($1, 'jxj', 'little_giant', '测试智造有限公司')
     RETURNING id`,
    [ent.id],
  )
  const { rows: [ev] } = await pool.query(
    `INSERT INTO business.record_event (record_id, event_type, year)
     VALUES ($1, 'award', $2)
     RETURNING id`,
    [rec.id, new Date().getFullYear()],
  )
  await pool.query(
    `INSERT INTO business.record_evidence (record_event_id, source_file, attachment)
     VALUES ($1, 'seed-952.xlsx', '合成名单')`,
    [ev.id],
  )

  // Seed a stored_file + lead_list_version + lead_list_version_source + row for lead-lists-version-export
  const { rows: [sf] } = await pool.query(
    `INSERT INTO business.stored_file (rel_path, filename, ext, bytes, sha256, created_at)
     VALUES ('lead-lists/seed-952.xlsx', 'seed-lead.xlsx', 'xlsx', 128, $1, '2026-12-06T00:00:00Z')
     RETURNING id`,
    ['a'.repeat(64)],
  )
  const { rows: [ver] } = await pool.query(
    `INSERT INTO business.lead_list_version (series, channel_code, list_type_code, acquired_on, request_hash, created_at)
     VALUES ('952测试名单', 'jxj', 'lead', '2026-12-06', 'req-hash-952-ver', '2026-12-06T00:00:00Z')
     RETURNING id`,
  )
  leadVersionId = Number(ver.id)
  const { rows: [src] } = await pool.query(
    `INSERT INTO business.lead_list_version_source (version_id, file_id, file_sha256, source_label, acquired_on, request_hash, created_at)
     VALUES ($1, $2, $3, '原始表', '2026-12-06', 'req-hash-952-src', '2026-12-06T00:00:00Z')
     RETURNING id`,
    [leadVersionId, sf.id, 'a'.repeat(64)],
  )
  await pool.query(
    `INSERT INTO business.lead_list_row (version_id, source_id, row_number, name, uscc, district)
     VALUES ($1, $2, 1, '测试智造有限公司', '91330200MA20952001', '鄞州区')`,
    [leadVersionId, src.id],
  )

  const rw = await startApp(false)
  rwBase = rw.baseUrl
  stopRw = rw.stop

  const ro = await startApp(true)
  roBase = ro.baseUrl
  stopRo = ro.stop
}, 120_000)

afterAll(async () => {
  try {
    await Promise.all([stopRw?.(), stopRo?.()])
  } finally {
    await fixturePool?.close()
    postgres?.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)

it('enforces #952 REST authz, SSE revocation, real artifact bytes, schedule namespace, and read-only behavior', async () => {
  const autoHeaders = { authorization: `Bearer ${restAutoKey}`, 'content-type': 'application/json' }
  const readHeaders = { authorization: `Bearer ${restReadKey}`, 'content-type': 'application/json' }
  const mcpHeaders = { authorization: `Bearer ${mcpKey}`, 'content-type': 'application/json' }
  const logsHeaders = { authorization: `Bearer ${logsReadKey}`, 'content-type': 'application/json' }
  const session = await signInFixtureAdmin(rwBase)

  // 1. Anonymous rejected with 401 across all #952 routes
  for (const path of [
    '/api/jobs',
    '/api/jobs/kinds',
    '/api/scheduled-tasks',
    '/api/task-center',
    '/api/task-center/events',
    '/api/roster/exports/current/capabilities',
    `/api/job-artifacts/${newJobId()}`,
    `/api/lead-lists/exports/${newJobId()}/download`,
  ]) {
    expect((await fetch(`${rwBase}${path}`)).status, `anon GET ${path}`).toBe(401)
  }

  // 2. Wrong surface (mcp_ingestion) or missing jobs:* (ops_logs_read) -> 403
  for (const h of [mcpHeaders, logsHeaders]) {
    expect((await fetch(`${rwBase}/api/jobs`, { headers: h })).status).toBe(403)
    expect((await fetch(`${rwBase}/api/task-center`, { headers: h })).status).toBe(403)
    expect((await fetch(`${rwBase}/api/task-center/events`, { headers: h })).status).toBe(403)
    expect((await fetch(`${rwBase}/api/scheduled-tasks`, { headers: h })).status).toBe(403)
  }

  // 3. rest_readonly can read, cannot write (403)
  const discovery = await fetch(`${rwBase}/api/jobs/kinds`, { headers: readHeaders })
  expect(discovery.status).toBe(200)
  expect((await discovery.json()).kinds).toContainEqual(expect.objectContaining({
    kind: 'roster_export_cleanup', status: 'ready', canSubmit: false, submissionReason: expect.stringContaining('jobs:write'),
  }))
  expect((await fetch(`${rwBase}/api/scheduled-tasks`, { headers: readHeaders })).status).toBe(200)
  expect((await fetch(`${rwBase}/api/jobs`, {
    method: 'POST',
    headers: readHeaders,
    body: JSON.stringify({ kind: 'roster_export_cleanup', params: { clientRequestId: 'ro-denied' } }),
  })).status).toBe(403)
  expect((await fetch(`${rwBase}/api/roster/exports/current/little-giant`, {
    method: 'POST',
    headers: readHeaders,
    body: JSON.stringify({ clientRequestId: 'ro-export-denied' }),
  })).status).toBe(403)

  // 4. Reject schedule: prefix on manual POST /api/jobs (400)
  const badSchedule = await fetch(`${rwBase}/api/jobs`, {
    method: 'POST',
    headers: autoHeaders,
    body: JSON.stringify({ kind: 'roster_export_cleanup', params: { clientRequestId: 'schedule:2026-12-06T00:00:00Z' } }),
  })
  expect(badSchedule.status).toBe(400)

  // 5. roster_export_cleanup manual run records admin initiator and task-center retry returns 409
  const cleanupSub = await fetch(`${rwBase}/api/jobs`, {
    method: 'POST',
    headers: session.headers,
    body: JSON.stringify({ kind: 'roster_export_cleanup', params: { clientRequestId: 'manual-952-cleanup' } }),
  })
  expect(cleanupSub.status).toBe(202)
  const { jobId: cleanupId } = await cleanupSub.json()
  const cleanupDone = await waitForTerminal(rwBase, cleanupId, autoHeaders)
  expect(cleanupDone).toMatchObject({
    state: 'done',
    initiatedByType: 'admin',
    initiatedById: 'fixture-admin-u1',
    initiatedVia: 'session',
    lastReopenedById: null,
    lastReopenedVia: null,
  })
  const executionActor = {
    type: 'job_worker', id: 'worker:roster_export_cleanup', via: 'job_runner',
    initiatedByType: 'admin', initiatedById: 'fixture-admin-u1',
  }
  const query = new URLSearchParams({ taskId: cleanupId, source: 'task', operation: 'task.finished' })
  await expect.poll(async () => {
    const list = await fetch(`${rwBase}/api/logs?${query}`, { headers: logsHeaders })
    const { rows } = await list.json()
    if (!rows?.length) return null
    const detail = await fetch(`${rwBase}/api/logs/${rows[0].id}`, { headers: logsHeaders })
    return detail.json()
  }).toMatchObject({ taskId: cleanupId, outcome: 'success', actor: executionActor })
  expect((await fetch(`${rwBase}/api/task-center/${cleanupId}/retry`, {
    method: 'POST',
    headers: autoHeaders,
  })).status).toBe(409)

  // 6. Real current-roster-export + real .xlsx bytes download with private, no-store
  const rosterSub = await fetch(`${rwBase}/api/roster/exports/current/little-giant`, {
    method: 'POST',
    headers: autoHeaders,
    body: JSON.stringify({ clientRequestId: 'roster-952-export-1' }),
  })
  expect(rosterSub.status).toBe(202)
  const { jobId: rosterJobId } = await rosterSub.json()
  const rosterDone = await waitForTerminal(rwBase, rosterJobId, autoHeaders)
  expect(rosterDone).toMatchObject({
    state: 'done',
    initiatedByType: 'admin',
    initiatedById: 'fixture-admin-u1',
    initiatedVia: 'api_key',
  })

  const rosterDownload = await fetch(`${rwBase}/api/job-artifacts/${rosterJobId}`, { headers: readHeaders })
  expect(rosterDownload.status).toBe(200)
  expect(rosterDownload.headers.get('cache-control')).toBe('private, no-store')
  const rosterWb = new ExcelJS.Workbook()
  await rosterWb.xlsx.load(Buffer.from(await rosterDownload.arrayBuffer()) as unknown as ArrayBuffer)
  expect(rosterWb.getWorksheet('有效企业')?.getRow(2).getCell(2).value).toBe('测试智造有限公司')

  // 7. Real lead-lists-version-export + real .xlsx bytes download with private, no-store
  const leadSub = await fetch(`${rwBase}/api/lead-lists/exports`, {
    method: 'POST',
    headers: autoHeaders,
    body: JSON.stringify({ versionId: leadVersionId, clientRequestId: randomUUID() }),
  })
  expect(leadSub.status).toBe(202)
  const { jobId: leadJobId } = await leadSub.json()
  const leadDone = await waitForTerminal(rwBase, leadJobId, autoHeaders)
  expect(leadDone).toMatchObject({
    state: 'done',
    initiatedByType: 'admin',
    initiatedById: 'fixture-admin-u1',
    initiatedVia: 'api_key',
  })
  const leadDownload = await fetch(`${rwBase}/api/lead-lists/exports/${leadJobId}/download`, { headers: readHeaders })
  expect(leadDownload.status).toBe(200)
  expect(leadDownload.headers.get('cache-control')).toBe('private, no-store')
  const leadWb = new ExcelJS.Workbook()
  await leadWb.xlsx.load(Buffer.from(await leadDownload.arrayBuffer()) as unknown as ArrayBuffer)
  expect(leadWb.getWorksheet('线索名单')?.getRow(2).getCell(6).value).toBe('测试智造有限公司')

  // 8. Real SSE stream connects with revocable key, then after revocation reconnect + download return 401
  const revocableHeaders = { authorization: `Bearer ${revocableKey}` }
  const sseAbort = new AbortController()
  const sseRes = await fetch(`${rwBase}/api/task-center/events`, {
    headers: revocableHeaders,
    signal: sseAbort.signal,
  })
  expect(sseRes.status).toBe(200)
  expect(sseRes.headers.get('content-type')).toContain('text/event-stream')
  const reader = sseRes.body!.getReader()
  const firstChunk = await reader.read()
  expect(new TextDecoder().decode(firstChunk.value)).toContain('retry:')
  sseAbort.abort()
  await reader.cancel().catch(() => {})

  // Revoke the key -> SSE reconnect, snapshot read, and artifact download immediately return 401
  await pool.query(`UPDATE business.auth_api_key SET enabled = false WHERE id = 'key-revocable-952'`)
  expect((await fetch(`${rwBase}/api/task-center/events`, { headers: revocableHeaders })).status).toBe(401)
  expect((await fetch(`${rwBase}/api/task-center/${rosterJobId}`, { headers: revocableHeaders })).status).toBe(401)
  expect((await fetch(`${rwBase}/api/job-artifacts/${rosterJobId}`, { headers: revocableHeaders })).status).toBe(401)
  expect((await fetch(`${rwBase}/api/lead-lists/exports/${leadJobId}/download`, { headers: revocableHeaders })).status).toBe(401)

  // 9. Read-only deployment (NUXT_DB_READONLY=1):
  //    - Authorized read & artifact downloads succeed (authorized=true, writable=false)
  //    - Scheduled tasks report enabled=false
  //    - POST /api/roster/difference-snapshots: read=200, create/retry rejected without mutating job rows
  const seededSnapId = newJobId()
  await pool.query(
    `INSERT INTO business.job (
       id, kind, params, state, result, created_at, finished_at,
       initiated_by_type, initiated_by_id, initiated_via
     )
     VALUES ($1, 'difference-snapshot', '{"clientRequestId":"ro-snap","backup":{"path":"/tmp/x","sha256":"abc"}}',
             'done', '{"scope":[],"items":[],"attempt":1,"completeness":"complete","counts":{"enterprises":0,"requests":0,"rows":0,"unfinished":0},"collectionPolicy":"per_enterprise_fresh_same_job_resume"}',
             '2026-12-06T00:00:00Z', '2026-12-06T00:01:00Z', 'admin', 'fixture-admin-u1', 'api_key')`,
    [seededSnapId],
  )
  const beforeRoCount = Number((await pool.query('SELECT COUNT(*) FROM business.job')).rows[0].count)

  const roListRes = await fetch(`${roBase}/api/task-center?tab=sme-roster&group=export`, { headers: autoHeaders })
  expect(roListRes.status).toBe(200)
  const roList = await roListRes.json()
  expect(roList).toMatchObject({ authorized: false, exportReady: false })
  const roExportRow = roList.rows.find((row: { id: string }) => row.id === rosterJobId)
  expect(roExportRow).toMatchObject({
    export: { canDownload: true, canRegenerate: false },
    capabilities: { cancel: false, retry: false },
  })

  expect((await fetch(`${roBase}/api/job-artifacts/${rosterJobId}`, { headers: autoHeaders })).status).toBe(200)
  expect((await fetch(`${roBase}/api/lead-lists/exports/${leadJobId}/download`, { headers: autoHeaders })).status).toBe(200)
  expect(await (await fetch(`${roBase}/api/scheduled-tasks`, { headers: autoHeaders })).json()).toMatchObject({ enabled: false })

  // difference-snapshots POST in read-only mode
  const roSnapRead = await fetch(`${roBase}/api/roster/difference-snapshots`, {
    method: 'POST',
    headers: autoHeaders,
    body: JSON.stringify({ action: 'read', jobId: seededSnapId }),
  })
  expect(roSnapRead.status).toBe(200)
  expect(await roSnapRead.json()).toMatchObject({ id: seededSnapId, state: 'done' })

  const roSnapCreate = await fetch(`${roBase}/api/roster/difference-snapshots`, {
    method: 'POST',
    headers: autoHeaders,
    body: JSON.stringify({ action: 'create', clientRequestId: 'ro-must-fail' }),
  })
  expect(roSnapCreate.status).toBe(403)

  const roSnapRetry = await fetch(`${roBase}/api/roster/difference-snapshots`, {
    method: 'POST',
    headers: autoHeaders,
    body: JSON.stringify({ action: 'retry', jobId: seededSnapId }),
  })
  expect(roSnapRetry.status).toBe(403)

  const afterRoCount = Number((await pool.query('SELECT COUNT(*) FROM business.job')).rows[0].count)
  expect(afterRoCount).toBe(beforeRoCount)
  const snapRowAfter = (await pool.query('SELECT state, last_reopened_by_id FROM business.job WHERE id = $1', [seededSnapId])).rows[0]
  expect(snapRowAfter).toEqual({ state: 'done', last_reopened_by_id: null })

  // 10. Generic POST /api/jobs rejects reserved schedule: clientRequestId before kind parser drops fields
  for (const payload of [
    { kind: 'render-pages', params: { files: ['synthetic.pdf'], clientRequestId: 'schedule:spoofed' } },
    { kind: 'render-pages', clientRequestId: 'schedule:top-level', params: { files: ['synthetic.pdf'] } },
  ]) {
    const res = await fetch(`${rwBase}/api/jobs`, {
      method: 'POST',
      headers: autoHeaders,
      body: JSON.stringify(payload),
    })
    expect(res.status).toBe(400)
  }
  expect(Number((await pool.query('SELECT COUNT(*) FROM business.job')).rows[0].count)).toBe(afterRoCount)

  // 11. Normal user (role='user') is rejected on read & write endpoints with zero job side effects
  const userToken = 'nbrest_normal_user_key_952'
  const userPasswordHash = await hashPassword('NormalUserPass#2026')
  await pool.query(
    `INSERT INTO business.auth_user (id, name, email, email_verified, created_at, updated_at, role, banned)
     VALUES ('user-normal-952', 'Normal User', 'normal-user-952@example.com', true, now(), now(), 'user', false)
     ON CONFLICT (id) DO NOTHING`,
  )
  await pool.query(
    `INSERT INTO business.auth_account (id, account_id, provider_id, user_id, password, created_at, updated_at)
     VALUES ('acct-normal-952', 'user-normal-952', 'credential', 'user-normal-952', $1, now(), now())
     ON CONFLICT (id) DO NOTHING`,
    [userPasswordHash],
  )
  await insertApiKey('key-normal-952', userToken, 'rest_automation', 'user-normal-952')
  const userKeyHeaders = { authorization: `Bearer ${userToken}`, 'content-type': 'application/json' }
  expect((await fetch(`${rwBase}/api/jobs/kinds`, { headers: userKeyHeaders })).status).toBe(401)
  expect((await fetch(`${rwBase}/api/roster/exports/current/capabilities`, { headers: userKeyHeaders })).status).toBe(401)
  expect((await fetch(`${rwBase}/api/jobs`, {
    method: 'POST',
    headers: userKeyHeaders,
    body: JSON.stringify({ kind: 'render-pages', params: { files: ['synthetic.pdf'] } }),
  })).status).toBe(401)
  expect((await fetch(`${rwBase}/api/jobs/${seededSnapId}`, { method: 'DELETE', headers: userKeyHeaders })).status).toBe(401)

  // Normal user cannot sign in for an admin browser session either
  const userSignIn = await fetch(`${rwBase}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: rwBase },
    body: JSON.stringify({ email: 'normal-user-952@example.com', password: 'NormalUserPass#2026' }),
  })
  expect(userSignIn.status).toBe(401)
  expect(Number((await pool.query('SELECT COUNT(*) FROM business.job')).rows[0].count)).toBe(afterRoCount)
  expect((await pool.query('SELECT state FROM business.job WHERE id = $1', [seededSnapId])).rows[0]).toEqual({ state: 'done' })
}, 120_000)
