import { listAllMcpTools } from '../../support/mcp-tools'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { defaultKeyHasher } from '@better-auth/api-key'
import { hashPassword } from 'better-auth/crypto'
import pg from 'pg'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { expect, it, vi } from 'vitest'
import { AUTH_API_KEY_PRESETS } from '../../../layers/core/server/utils/auth-contract'
import { reserveLoopbackPort, spawnCompiledApp, stopOwnedChild, waitForHttp } from '../../support/owned-process.mjs'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import coreManifest from '../../../layers/core/lib/core/manifest'
import rosterManifest from '../../../layers/sme-roster/manifest'

const bin = process.env.TEST_POSTGRES_STARTUP_BIN || process.env.ROSTER_TEST_POSTGRES_BIN

vi.mock('../../../server/install-application', () => ({ installApplicationServer() {} }))

async function openTaskEvents(base: string, headers: HeadersInit) {
  const controller = new AbortController()
  const response = await fetch(`${base}/api/task-center/events`, {
    headers,
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]),
  })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  expect(response.headers.get('cache-control')).toContain('no-store')
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  async function nextFrame(): Promise<string | null> {
    while (!buffer.includes('\n\n')) {
      const chunk = await reader.read()
      if (chunk.done) return null
      buffer += chunk.value
    }
    const end = buffer.indexOf('\n\n')
    const frame = buffer.slice(0, end)
    buffer = buffer.slice(end + 2)
    return frame
  }
  expect(await nextFrame()).toBe('retry: 3000')
  return { nextFrame, close: () => controller.abort() }
}

it.skipIf(!bin)('checks PostgreSQL-only runtime readiness, read-only tasks, committed SSE and two-schema restore', async () => {
  const dir = mkdtempSync('/tmp/pg-startup-')
  let runtime: Awaited<ReturnType<typeof postgresRuntimeFixture>> | undefined
  try {
    const fixture = await postgresRuntimeFixture({ dir, bin })
    runtime = fixture
    const url = new URL(fixture.url)
    const pgEnv = {
      PATH: process.env.PATH, LC_ALL: 'C', PGHOST: url.searchParams.get('host')!,
      PGPORT: url.port || '5432', PGUSER: url.username, PGDATABASE: url.pathname.slice(1), PGSQL_BIN: bin!,
    }
    const query = (sql: string) => fixture.psql(['-At', '-c', sql]).trim()
    query(`
      INSERT INTO business.enterprise (name, name_norm) VALUES ('启动验证企业', '启动验证企业');
      INSERT INTO business.record (enterprise_id, title_code, source) VALUES (1, 'innovative_sme', 'jxj');
      SELECT setval('business.record_id_seq', 33);
      UPDATE runtime_logs.log_policy SET "retentionDays" = 30, "maxBytes" = 1048576 WHERE id = 1;
      CREATE ROLE fixture_logs LOGIN;
      GRANT USAGE ON SCHEMA runtime_logs TO fixture_logs;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA runtime_logs TO fixture_logs;
      GRANT SELECT, USAGE ON ALL SEQUENCES IN SCHEMA runtime_logs TO fixture_logs;
    `)

    const logConnection = new URL(fixture.url)
    logConnection.username = 'fixture_logs'
    const apiToken = 'startup-fixture-token'
    const headers = { authorization: `Bearer ${apiToken}` }
    const adminEmail = 'startup-admin@example.com'
    const adminPassword = 'StartupAdminPass#2026'
    const adminPasswordHash = await hashPassword(adminPassword)
    const apiKeyHash = await defaultKeyHasher(apiToken)
    const restPermissions = JSON.stringify(AUTH_API_KEY_PRESETS.rest_automation.permissions)
    query(`
      INSERT INTO business.auth_user (id, name, email, email_verified, created_at, updated_at, role, banned)
      VALUES ('startup-admin-u1', 'Startup Admin', '${adminEmail}', true, now(), now(), 'admin', false);
      INSERT INTO business.auth_account (id, account_id, provider_id, user_id, password, created_at, updated_at)
      VALUES ('startup-admin-a1', 'startup-admin-u1', 'credential', 'startup-admin-u1', '${adminPasswordHash.replaceAll("'", "''")}', now(), now());
      INSERT INTO business.auth_api_key (
        id, config_id, name, start, reference_id, prefix, key,
        enabled, rate_limit_enabled, rate_limit_time_window, rate_limit_max, request_count,
        created_at, updated_at, permissions
      )
      VALUES (
        'startup-admin-k1', 'default', 'startup-rest', 'startu', 'startup-admin-u1', 'nbrest_', '${apiKeyHash.replaceAll("'", "''")}',
        true, false, 60000, 60000, 0, now(), now(), '${restPermissions.replaceAll("'", "''")}'
      );
    `)
    async function signInStartupAdmin(base: string) {
      const res = await fetch(`${base}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: base },
        body: JSON.stringify({ email: adminEmail, password: adminPassword }),
      })
      expect(res.status).toBe(200)
      const cookie = res.headers.getSetCookie().map(c => c.split(';', 1)[0]!).join('; ')
      return { cookie, origin: base, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
    }
    async function withApp(readOnly: boolean, checks: (base: string) => Promise<void>) {
      const port = await reserveLoopbackPort()
      const child = spawnCompiledApp(port, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          // Run the production signal handler even when Vitest itself runs in CI.
          CI: undefined, TEST: undefined,
          NUXT_DB_READONLY: readOnly ? '1' : '0',
          NUXT_POSTGRES_DIRECTORY_URL: fixture.url,
          NUXT_POSTGRES_AUTH_URL: fixture.url,
          NUXT_POSTGRES_LOG_URL: readOnly ? logConnection.href : undefined,
          NUXT_ROSTER_EXPORT_DIR: join(dir, 'exports'),
          NUXT_FILES_DIR: join(dir, 'files'),
          NUXT_INCOMING_DIR: join(dir, 'incoming'),
          NUXT_API_TOKEN: apiToken,
          NUXT_MCP_TOKEN: apiToken,
        },
      })
      let output = ''
      for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output = (output + data).slice(-3000) })
      const base = `http://127.0.0.1:${port}`
      try {
        await waitForHttp(`${base}/api/health`, { child, timeoutMs: 8_000 })
        await checks(base)
      } catch (cause) {
        throw new Error(output || 'Compiled app produced no startup output', { cause })
      } finally {
        // srvx can drain connections for five seconds before the Nitro close hooks.
        await stopOwnedChild(child, 10_000)
      }
      // The process group can become empty before Node reports the child's exit.
      if (child.exitCode === null && child.signalCode === null) await once(child, 'exit')
      expect(child.exitCode, `Compiled app shutdown: signal=${child.signalCode}\n${output}`).toBe(0)
    }

    await withApp(false, async base => {
      const healthUrl = `${base}/api/health`
      expect(await (await fetch(healthUrl)).json()).toEqual({ ok: true, status: 'ok' })
      query('ALTER TABLE runtime_logs.log_policy RENAME TO offline_policy')
      const unavailable = await fetch(healthUrl, { headers: { accept: 'application/json' } })
      expect(unavailable.status).toBe(503)
      expect(await unavailable.json()).toMatchObject({ data: { code: 'postgresql_runtime_unavailable' } })
      query('ALTER TABLE runtime_logs.offline_policy RENAME TO log_policy')
      expect((await fetch(healthUrl)).status).toBe(200)
      query('ALTER TABLE business.job RENAME COLUMN cancel_requested TO offline_cancel')
      const noJobSchema = await fetch(healthUrl, { headers: { accept: 'application/json' } })
      expect(noJobSchema.status).toBe(503)
      expect(await noJobSchema.json()).toMatchObject({ data: { code: 'postgresql_runtime_unavailable' } })
      query('ALTER TABLE business.job RENAME COLUMN offline_cancel TO cancel_requested')
      expect((await fetch(healthUrl)).status).toBe(200)
      const kindsResponse = await fetch(`${base}/api/jobs/kinds`, { headers })
      expect(kindsResponse.status).toBe(200)
      const { kinds } = await kindsResponse.json()
      expect(kinds).toEqual(expect.arrayContaining([
        'render-pages', 'ocr', 'difference-snapshot', 'platform-query-batch',
        'current-roster-export', 'lead-lists-version-export',
      ].map(kind => expect.objectContaining({ kind, status: 'ready' }))))
      const sessionHeaders = await signInStartupAdmin(base)
      const credentials = await fetch(`${base}/api/settings/credentials`, {
        method: 'PATCH',
        headers: sessionHeaders,
        body: JSON.stringify({ 'core.ocrToken': 'fixture-ocr-credential' }),
      })
      expect(credentials.status).toBe(200)
      expect(await credentials.json()).toMatchObject({
        'core.ocrToken': { configured: true, source: 'saved', masked: 'fix********ial' },
      })
    })

    const id = '01J00000000000000000000000'
    const batchId = '01J00000000000000000000001'
    const snapshotId = '01J00000000000000000000002'
    query(`INSERT INTO business.job (id, kind, params, state, result, created_at) VALUES
      ('${id}', 'render-pages', '{}', 'queued', NULL, '2026-11-20T00:00:00.000Z'),
      ('${batchId}', 'platform-query-batch', '{"items":[],"limits":{"maxRequests":10,"maxRows":100,"maxDurationMs":5000,"maxResultBytes":65536}}', 'done',
        '{"attempt":1,"items":[],"completeness":"complete"}', '2026-11-20T00:00:00.000Z'),
      ('${snapshotId}', 'difference-snapshot', '{}', 'done', '{"completeness":"complete"}', '2026-11-20T00:00:00.000Z')`)
    await withApp(true, async base => {
      const sessionHeaders = await signInStartupAdmin(base)
      const get = async (path: string, customHeaders: Record<string, string> = headers) => {
        const response = await fetch(base + path, { headers: customHeaders })
        expect(response.status, path).toBe(200)
        return response.json()
      }
      expect(await get('/api/jobs?view=summary')).toMatchObject({ total: 3 })
      expect(await get('/api/settings/credentials', { cookie: sessionHeaders.cookie })).toMatchObject({
        'core.ocrToken': { configured: true, source: 'saved', masked: 'fix********ial' },
      })
      expect(await get('/api/logs/policy', { cookie: sessionHeaders.cookie })).toMatchObject({ retentionDays: 30, maxBytes: 1048576 })
      expect(await get('/api/scheduled-tasks')).toMatchObject({
        enabled: false,
        items: expect.arrayContaining([expect.objectContaining({ id: 'roster_export_cleanup', nextRunAt: null })]),
      })
      expect(await get('/api/jobs?kind=render-pages')).toMatchObject({ total: 1, rows: [{ id, params: {} }] })
      expect(await get(`/api/jobs/${id}`)).toMatchObject({ id, state: 'queued' })
      expect(await get('/api/task-center')).toMatchObject({
        total: 3, exportReady: false, authorized: false,
        rows: expect.arrayContaining([expect.objectContaining({
          id, capabilities: expect.objectContaining({ cancel: false, retry: false, retryItemIds: [] }),
        })]),
      })
      expect(await get(`/api/task-center/${id}`)).toMatchObject({ id, state: 'queued', capabilities: { cancel: false } })
      expect(await get(`/api/platform/batches/${batchId}`)).toMatchObject({ batchId, state: 'done', attempt: 1 })
      expect(await get(`/api/roster/difference-snapshots/${snapshotId}`)).toMatchObject({
        id: snapshotId, state: 'done', result: { completeness: 'complete' },
      })
      const mcp = new Client({ name: 'pg-startup-fixture', version: '1' })
      await mcp.connect(new StreamableHTTPClientTransport(new URL('/mcp', base), { requestInit: { headers: sessionHeaders } }))
      try {
        const { tools } = await listAllMcpTools(params => mcp.listTools(params))
        expect(tools.map(tool => tool.name).sort()).toEqual([
          ...coreManifest.mcpTools!, ...rosterManifest.mcpTools!,
        ].sort())
        const calls = [
          ['get_platform_batch', { batchId }, { batchId, state: 'done', attempt: 1 }],
          ['difference_snapshot', { action: 'read', jobId: snapshotId }, { id: snapshotId, state: 'done' }],
          ['get_runtime_log_policy', {}, { retentionDays: 30, maxBytes: 1048576 }],
        ] as const
        for (const [name, args, expected] of calls) {
          const result = await mcp.callTool({ name, arguments: args })
          expect(result.isError, JSON.stringify(result)).not.toBe(true)
          const content = result.content as { type: string; text: string }[]
          expect(JSON.parse(content[0]!.text)).toMatchObject(expected)
        }
      } finally {
        await mcp.close()
      }
      expect((await get('/api/jobs/kinds')).kinds).toEqual(expect.arrayContaining([
        expect.objectContaining({ kind: 'render-pages', status: 'ready', canSubmit: false, submissionReason: '当前任务中心只读' }),
      ]))
      expect((await get('/api/roster/exports/current/capabilities')).exports).toEqual(expect.arrayContaining([
        expect.objectContaining({ ready: false }),
      ]))
      expect((await fetch(`${base}/api/jobs/${id}`, { method: 'DELETE', headers })).status).toBe(403)
      expect((await fetch(`${base}/api/task-center/${id}/cancel`, { method: 'POST', headers })).status).toBe(403)
      expect((await fetch(`${base}/api/jobs`, {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'render-pages', params: { files: ['fixture.pdf'] } }),
      })).status).toBe(403)
    })
    const listeners = () => query(`SELECT pid FROM pg_stat_activity
      WHERE application_name = 'task-center-events' ORDER BY pid`).split('\n').filter(Boolean)
    const ready = 'event: ready\ndata:'
    const changed = 'event: changed\ndata:'
    const update = `UPDATE business.job SET progress = '{"done":4,"total":8}' WHERE id = '${id}'`
    await withApp(true, async base => {
      const first = await openTaskEvents(base, headers)
      const second = await openTaskEvents(base, headers)
      try {
        expect(await first.nextFrame()).toBe(ready)
        expect(await second.nextFrame()).toBe(ready)
        expect(listeners()).toHaveLength(1)
        first.close()
        await withApp(true, async otherBase => {
          const other = await openTaskEvents(otherBase, headers)
          try {
            expect(await other.nextFrame()).toBe(ready)
            expect(listeners()).toHaveLength(2)
            const next = second.nextFrame()
            const writer = new pg.Client({ connectionString: fixture.url })
            await writer.connect()
            try {
              await writer.query('BEGIN')
              await writer.query(update)
              expect(await Promise.race([next, delay(200, 'quiet')])).toBe('quiet')
              await writer.query('ROLLBACK')
              expect(await Promise.race([next, delay(200, 'quiet')])).toBe('quiet')
              await writer.query(`BEGIN; ${update}; COMMIT`)
            } finally {
              await writer.end()
            }
            expect(await next).toBe(changed)
            expect(await other.nextFrame()).toBe(changed)
            for (const endpoint of [base, otherBase]) {
              const response = await fetch(`${endpoint}/api/task-center/${id}`, { headers })
              expect(await response.json()).toMatchObject({ progress: { done: 4, total: 8 } })
            }

            expect(query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
              WHERE application_name = 'task-center-events'`)).toBe('t\nt')
            expect(await second.nextFrame()).toBeNull()
            expect(await other.nextFrame()).toBeNull()
          } finally {
            other.close()
          }
        })
      } finally {
        first.close()
        second.close()
      }

      query('DROP TRIGGER task_center_changed ON business.job')
      const unavailable = await openTaskEvents(base, headers)
      try {
        expect(await unavailable.nextFrame()).toBeNull()
      } finally {
        unavailable.close()
      }

      fixture.psql(['-f', 'db/postgresql/job-notifications.sql'])
      query(`UPDATE business.job SET progress = '{"done":5,"total":8}' WHERE id = '${id}'`)
      const reconnected = await openTaskEvents(base, headers)
      expect(await reconnected.nextFrame()).toBe(ready)
      const snapshot = await fetch(`${base}/api/task-center/${id}`, { headers })
      expect(await snapshot.json()).toMatchObject({ progress: { done: 5, total: 8 } })
      expect(await reconnected.nextFrame()).toBe(': heartbeat')
      reconnected.close()
      await expect.poll(listeners).toEqual([])

      const openAtShutdown = await openTaskEvents(base, headers)
      expect(await openAtShutdown.nextFrame()).toBe(ready)
    })
    await expect.poll(listeners).toEqual([])
    expect(query(`SELECT state FROM business.job WHERE id = '${id}'`)).toBe('queued')

    const restoreRelationCount = query(`SELECT
      (SELECT count(*) FROM information_schema.tables WHERE table_schema IN ('business', 'runtime_logs') AND table_type = 'BASE TABLE') +
      (SELECT count(*) FROM pg_sequences WHERE schemaname IN ('business', 'runtime_logs'))`)
    for (let run = 0; run < 2; run++) {
      const report = execFileSync('bash', ['upgrade/pg/2026-11-data-compaction/verify-restore.sh'], {
        env: { ...pgEnv, TMPDIR: dir }, encoding: 'utf8',
      })
      expect(report).toContain(`Matched table hashes and sequence states for ${restoreRelationCount} relations.`)
      expect(query("SELECT count(*) FROM pg_database WHERE datname LIKE 'restore_%'")).toBe('0')
      expect(query('SELECT last_value FROM business.record_id_seq')).toBe('33')
    }
  } finally {
    try { runtime?.close() } finally { rmSync(dir, { recursive: true, force: true }) }
  }
}, 90000)
