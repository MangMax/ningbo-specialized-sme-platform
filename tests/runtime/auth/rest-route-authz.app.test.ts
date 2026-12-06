import { spawn } from 'node:child_process'
import { closeSync, existsSync, openSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { minimalPdf } from '../../support/minimal-pdf'
import { readDevelopmentDiscovery } from '../../roster/current-export/fixtures/specialized-export'
import { reserveLoopbackPort, spawnCompiledApp, stopOwnedChild, waitForHttp } from '../../support/owned-process.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')

it('publishes the credentials and permissions accepted by file parse operations', async () => {
  const spec = await readDevelopmentDiscovery()
  const schemes = spec.components.securitySchemes
  expect(schemes.bearerAuth).toMatchObject({ type: 'http', scheme: 'bearer' })
  expect(schemes.apiKeyHeader).toMatchObject({ type: 'apiKey', in: 'header', name: 'X-API-Key' })
  expect(schemes.adminSession).toMatchObject({ in: 'cookie', name: '__Secure-better-auth.session_token' })
  expect(schemes.localAdminSession).toMatchObject({ in: 'cookie', name: 'better-auth.session_token' })

  const path = '/api/files/{id}/parse-result'
  for (const [method, suffix] of [
    ['get', ''], ['get', '/history'], ['put', ''], ['patch', ''], ['post', '/preflight'], ['post', '/commit'],
  ] as const) {
    const operation = spec.paths[path + suffix][method]
    expect(operation.description).toContain(method === 'get' ? 'business:read' : 'business:write')
    expect(operation.security).toEqual(expect.arrayContaining([
      { bearerAuth: [] }, { apiKeyHeader: [] }, { adminSession: [] }, { localAdminSession: [] },
    ]))
    expect(operation.responses).toHaveProperty('401')
    expect(operation.responses).toHaveProperty('403')
    expect(operation.description).not.toMatch(/NUXT_API_TOKEN|X-API-Token/i)
  }
  expect(spec.paths[path + '/commit'].post.requestBody.content['application/json'].schema.required)
    .toEqual(['parts', 'inputRef', 'expectedVersion', 'idempotencyKey', 'reason'])
}, 90_000)

it('documents business read access for roster write status, events and evidence', async () => {
  const { paths } = await readDevelopmentDiscovery()
  for (const path of ['/api/roster/browser-context', '/api/roster/events/{id}', '/api/roster/evidence/{id}']) {
    const operation = paths[path].get
    expect(operation.description).toContain('business:read')
    expect(operation.security).toEqual(expect.arrayContaining([
      { bearerAuth: [] }, { apiKeyHeader: [] }, { adminSession: [] }, { localAdminSession: [] },
    ]))
    expect(operation.responses).toHaveProperty('401')
    expect(operation.responses).toHaveProperty('403')
  }
}, 90_000)

const CLI_PATH = join(ROOT, 'scripts/admin-auth.mjs')
const AUTH_SECRET = 'synthetic-rest-authz-secret-must-be-at-least-32-chars'
// Minimal valid 1x1 PNG bytes for testing GET /api/pdf-pages?page=1
const MINIMAL_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
)
const MINIMAL_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8')

function runCli(args: string[], env: NodeJS.ProcessEnv, password?: string, dir?: string): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise(async (resolvePromise) => {
    let pwPath: string | undefined
    let pwFd: number | undefined
    const finalArgs = [...args]
    const stdio: Array<'ignore' | 'pipe' | number> = ['ignore', 'pipe', 'pipe']
    if (password !== undefined && dir) {
      pwPath = join(dir, `pw-${Math.random().toString(36).slice(2)}.txt`)
      await writeFile(pwPath, password + '\n', { mode: 0o600 })
      pwFd = openSync(pwPath, 'r')
      stdio.push(pwFd)
      finalArgs.push('--password-fd', '3')
    }
    const child = spawn(process.execPath, [CLI_PATH, ...finalArgs], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio,
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', chunk => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', chunk => { stderr += chunk.toString('utf8') })
    child.on('close', async (code) => {
      if (pwFd !== undefined) closeSync(pwFd)
      if (pwPath) await rm(pwPath, { force: true })
      resolvePromise({ status: code ?? 1, stdout, stderr })
    })
  })
}

function cookiePair(setCookies: string[]): string {
  return setCookies.map(c => c.split(';', 1)[0]!).join('; ')
}

async function startBuiltServer(options: {
  dir: string
  directoryUrl: string
  authUrl: string
  readOnly?: boolean
  legacyApiToken?: string
}) {
  const port = await reserveLoopbackPort()
  const baseUrl = `http://127.0.0.1:${port}`
  let output = ''
  const child = spawnCompiledApp(port, {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      NUXT_PUBLIC_SITE_URL: baseUrl,
      NUXT_BETTER_AUTH_SECRET: AUTH_SECRET,
      NUXT_POSTGRES_DIRECTORY_URL: options.directoryUrl,
      NUXT_POSTGRES_AUTH_URL: options.authUrl,
      NUXT_POSTGRES_LOG_URL: options.directoryUrl,
      NUXT_POSTGRES_LOG_SCHEMA: 'runtime_logs',
      NUXT_DB_READONLY: options.readOnly ? '1' : '0',
      NUXT_FILES_DIR: join(options.dir, 'files'),
      NUXT_INCOMING_DIR: join(options.dir, 'incoming'),
      NUXT_ROSTER_EXPORT_DIR: join(options.dir, 'exports'),
      ...(options.legacyApiToken ? { NUXT_API_TOKEN: options.legacyApiToken } : {}),
    },
  })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { output = (output + chunk.toString('utf8')).slice(-12000) })
  }
  try {
    await waitForHttp(`${baseUrl}/api/health`, { timeoutMs: 30_000, child })
  } catch (error) {
    await stopOwnedChild(child)
    throw new Error(`Built server failed to start: ${String(error)}\n${output}`, { cause: error })
  }
  return {
    baseUrl,
    stop: () => stopOwnedChild(child),
  }
}

it('enforces REST action authz, CSRF, file/PDF/tus guards, trusted actor injection across audit groups, and read-only mode', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rest-route-authz-'))
  const filesDir = join(dir, 'files')
  const incomingDir = join(dir, 'incoming')
  await mkdir(join(filesDir, 'jxj/announcement/2026'), { recursive: true })
  await mkdir(join(filesDir, 'jxj/announcement/2026/.sample.pdf.pages'), { recursive: true })
  await mkdir(incomingDir, { recursive: true })

  // Write a real PDF + rendered PNG page + manifest v2 for file/PDF-page read tests
  const pdfRelPath = 'jxj/announcement/2026/sample.pdf'
  const pdfAbsPath = join(filesDir, pdfRelPath)
  await writeFile(pdfAbsPath, MINIMAL_PDF)
  const pdfSha = createHash('sha256').update(MINIMAL_PDF).digest('hex')
  const pageRelPath = 'jxj/announcement/2026/.sample.pdf.pages/p001.png'
  await writeFile(join(filesDir, pageRelPath), MINIMAL_PNG)
  await writeFile(
    join(filesDir, 'jxj/announcement/2026/.sample.pdf.pages/.pages.json'),
    JSON.stringify({
      version: 2,
      file: pdfRelPath,
      sourceSha256: pdfSha,
      sourceBytes: MINIMAL_PDF.length,
      dpi: 300,
      pages: [{ page: 1, relPath: pageRelPath, width: 1, height: 1, bytes: MINIMAL_PNG.length }],
    }),
  )

  const fixture = await postgresRuntimeFixture({ dir })
  const cliEnv = {
    NUXT_POSTGRES_DIRECTORY_URL: fixture.url,
    NUXT_POSTGRES_AUTH_URL: fixture.url,
    NUXT_BETTER_AUTH_SECRET: AUTH_SECRET,
  }
  const query = (sql: string) => fixture.psql(['-At', '-c', sql]).trim()

  let server: Awaited<ReturnType<typeof startBuiltServer>> | undefined
  let roServer: Awaited<ReturnType<typeof startBuiltServer>> | undefined

  try {
    // 1. Provision admin + preset API keys via CLI
    expect((await runCli(['bootstrap', '--email', 'admin@example.com', '--name', 'Admin One'], cliEnv, 'AdminPass#2026', dir)).status).toBe(0)
    const adminId = query(`SELECT id FROM business.auth_user WHERE email = 'admin@example.com'`)
    expect(adminId).toBeTruthy()

    const issueKey = async (name: string, preset: string) => {
      const res = await runCli(['create-api-key', '--email', 'admin@example.com', '--name', name, '--preset', preset], cliEnv)
      expect(res.status, res.stderr).toBe(0)
      return JSON.parse(res.stdout) as { id: string; key: string; preset: string }
    }

    const restReadonly = await issueKey('ro-key', 'rest_readonly')
    const restAuto1 = await issueKey('auto-key-1', 'rest_automation')
    const restAuto2 = await issueKey('auto-key-2', 'rest_automation')
    const mcpKey = await issueKey('mcp-key', 'mcp_ingestion')

    // 2. Seed controlled business fixtures + historical audit rows across Groups A/B/C/D + registered file + done snapshot job
    query(`
      INSERT INTO business.stored_file (id, rel_path, filename, display_name, ext, bytes, sha256, created_at)
      VALUES (101, '${pdfRelPath}', 'sample.pdf', 'sample.pdf', '.pdf', ${MINIMAL_PDF.length}, '${pdfSha}', '2026-01-01T00:00:00.000Z');
      SELECT setval('business.stored_file_id_seq', 200);

      INSERT INTO business.enterprise (id, name, name_norm, uscc_norm, district, reg_status)
      VALUES (10, '宁波测试制造有限公司', '宁波测试制造有限公司', '91330200MA2000010X', '海曙区', '存续');
      SELECT setval('business.enterprise_id_seq', 100);

      INSERT INTO business.enterprise_alias (id, enterprise_id, name, name_norm, source_kind, source_ref_id, verification_status, version, created_at)
      VALUES (20, 10, '宁波测试旧名有限公司', '宁波测试旧名有限公司', 'manual', 0, 'pending', 1, '2025-01-01T00:00:00.000Z');
      SELECT setval('business.enterprise_alias_id_seq', 100);

      INSERT INTO business.record (id, enterprise_id, title_code, source)
      VALUES (30, 10, 'little_giant', 'jxj');
      SELECT setval('business.record_id_seq', 100);

      INSERT INTO business.record_event (id, record_id, event_type, year, decided_year, batch_seq, revision)
      VALUES (40, 30, 'award', 2024, 2024, 1, 1);
      SELECT setval('business.record_event_id_seq', 100);

      INSERT INTO business.record_evidence (id, record_event_id, source_file, attachment, list_no)
      VALUES (50, 40, '${pdfRelPath}', '附件1', 1);
      SELECT setval('business.record_evidence_id_seq', 100);

      INSERT INTO business.enterprise_indicator_value (id, enterprise_id, metric, year, basis, original_value, unit, amount, material, locator)
      VALUES (60, 10, 'revenue', 2024, '申报表', '1234.56', '万元', 1234.56, '2024年审计报告', '第1页');
      SELECT setval('business.enterprise_indicator_value_id_seq', 100);

      -- Historical audit rows (Groups A, C, D) to verify backward-compatible readback
      INSERT INTO business.enterprise_profile_audit (enterprise_id, idempotency_key, request_hash, before_version, after_version, before, after, actor, basis, created_at)
      VALUES (10, 'legacy-prof-1', repeat('a', 64), repeat('b', 64), repeat('c', 64), '{}', '{}', '{"type":"user","id":"historical-clerk"}', '历史更正', '2025-01-02T00:00:00.000Z');

      INSERT INTO business.enterprise_alias_audit (alias_id, enterprise_id, action, actor, basis, idempotency_key, request_hash, before, after, created_at)
      VALUES (20, 10, 'confirm', '历史经办人张三', '历史登记', 'legacy-alias-1', repeat('d', 64), '{}', '{}', '2025-01-02T00:00:00.000Z');

      INSERT INTO business.import_batch (id, idempotency_key, source_kind, source_identity, status, created_at)
      VALUES (1, 'legacy-batch-1', 'jxj', 'legacy-src', 'committed', '2025-01-02T00:00:00.000Z');
      SELECT setval('business.import_batch_id_seq', 100);

      INSERT INTO business.event_correction_audit (event_id, batch_id, record_id, enterprise_id, before, after, evidence, source_identity, actor_type, actor_id, basis, corrected_at)
      VALUES (40, 1, 30, 10, '{}', '{}', '[]', 'legacy-src', 'user', 'historical-reviewer', '历史复核', '2025-01-02T00:00:00.000Z');

      INSERT INTO business.import_batch (id, idempotency_key, source_kind, source_identity, created_at)
      VALUES (701, 'reviewed-receipt', 'announcement', 'fixture/receipt', '2026-01-01T00:00:00Z');
      INSERT INTO business.import_receipt
        (id, batch_id, operation, request_hash, status, summary, item_results, created_at, completed_at)
      VALUES (702, 701, 'commit', repeat('e', 64), 'committed', '{"written":1}',
        '[{"ok":true,"kind":"record_event","ref":"fixture-row"}]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:01Z');

      INSERT INTO business.job (id, kind, params, state, result, created_at)
      VALUES ('01J95000000000000000000001', 'difference-snapshot', '{}', 'done', '{"completeness":"complete"}', '2026-01-01T00:00:00.000Z');
    `)

    // 3. Start compiled app (writable mode) with a legacy NUXT_API_TOKEN set to prove it is NOT accepted
    const legacyToken = 'legacy-static-token-must-fail'
    server = await startBuiltServer({
      dir,
      directoryUrl: fixture.url,
      authUrl: fixture.url,
      readOnly: false,
      legacyApiToken: legacyToken,
    })
    const base = server.baseUrl

    // 4. Public /api/health & unmatched /api/* (404)
    const healthRes = await fetch(`${base}/api/health`)
    expect(healthRes.status).toBe(200)
    expect(await healthRes.json()).toEqual({ ok: true, status: 'ok' })
    expect((await fetch(`${base}/api/health`, { method: 'HEAD' })).status).toBe(405)

    const unmatchedRes = await fetch(`${base}/api/nonexistent-route-950`)
    expect(unmatchedRes.status).toBe(404)

    // 5. Anonymous 401 & legacy NUXT_API_TOKEN 401 & conflicting headers 400 & MCP-only key 403
    for (const path of [
      '/api/core/enterprises',
      '/api/files',
      `/api/files/${pdfRelPath}`,
      '/api/files/101',
      `/api/pdf-pages?file=${encodeURIComponent(pdfRelPath)}`,
      `/api/pdf-pages?file=${encodeURIComponent(pdfRelPath)}&page=1`,
      '/api/settings/credentials',
      '/api/export',
      '/api/roster/export',
      '/api/roster/difference-snapshots/01J95000000000000000000001',
    ]) {
      expect((await fetch(`${base}${path}`)).status, `anon GET ${path}`).toBe(401)
      expect((await fetch(`${base}${path}`, { headers: { authorization: `Bearer ${legacyToken}` } })).status, `legacy token GET ${path}`).toBe(401)
    }
    expect((await fetch(`${base}/api/files/${pdfRelPath}`, { method: 'HEAD' })).status).toBe(401)
    expect((await fetch(`${base}/api/uploads`, { method: 'POST', headers: { 'tus-resumable': '1.0.0', 'upload-length': '4' } })).status).toBe(401)
    expect((await fetch(`${base}/api/roster/difference-snapshots`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: 'not-json' })).status).toBe(401)

    // Conflicting Authorization + X-API-Key -> 400 ambiguous_credentials
    const conflictRes = await fetch(`${base}/api/core/enterprises`, {
      headers: { authorization: `Bearer ${restReadonly.key}`, 'x-api-key': restAuto1.key },
    })
    expect(conflictRes.status).toBe(400)
    expect(await conflictRes.json()).toMatchObject({ error: { code: 'ambiguous_credentials' } })

    // MCP-only key on REST -> 403 forbidden
    const mcpOnRest = await fetch(`${base}/api/core/enterprises`, {
      headers: { authorization: `Bearer ${mcpKey.key}` },
    })
    expect(mcpOnRest.status).toBe(403)
    expect(await mcpOnRest.json()).toMatchObject({ error: { code: 'forbidden' } })

    // 6. rest_readonly Key: allowed on reads, match-candidates, difference-snapshots(read), files/PDF/exports; 403 on writes & credentials
    const roHeaders = { authorization: `Bearer ${restReadonly.key}` }
    for (const path of [
      '/api/roster/browser-context',
      '/api/roster/events/40', '/api/roster/events/40?official=latest',
      '/api/roster/evidence/50', '/api/roster/evidence/50?official=latest', '/api/roster/evidence/50?official=history',
    ]) {
      expect((await fetch(base + path)).status, path).toBe(401)
      expect((await fetch(base + path, { headers: roHeaders })).status, path).toBe(200)
    }
    expect((await fetch(`${base}/api/core/enterprises`, { headers: roHeaders })).status).toBe(200)
    expect((await fetch(`${base}/api/core/enterprises/match-candidates`, {
      method: 'POST',
      headers: { ...roHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ rows: [{ key: 'r1', name: '宁波测试制造有限公司' }] }),
    })).status).toBe(200)

    // File GET/HEAD with Range & If-None-Match + Cache-Control: private, no-store
    const fileRangeRes = await fetch(`${base}/api/files/${pdfRelPath}`, {
      headers: { ...roHeaders, range: 'bytes=0-7', 'if-none-match': '"fake-etag"' },
    })
    expect(fileRangeRes.status).toBe(206)
    expect(fileRangeRes.headers.get('cache-control')).toBe('private, no-store')
    expect(Buffer.from(await fileRangeRes.arrayBuffer()).toString('utf8')).toBe('%PDF-1.4')

    const fileHeadRes = await fetch(`${base}/api/files/101`, { method: 'HEAD', headers: roHeaders })
    expect(fileHeadRes.status).toBe(200)
    expect(fileHeadRes.headers.get('cache-control')).toBe('private, no-store')

    // PDF pages JSON + PNG branches
    const pdfJsonRes = await fetch(`${base}/api/pdf-pages?file=${encodeURIComponent(pdfRelPath)}`, { headers: roHeaders })
    expect(pdfJsonRes.status).toBe(200)
    expect(pdfJsonRes.headers.get('cache-control')).toBe('private, no-store')
    const pdfPngRes = await fetch(`${base}/api/pdf-pages?file=${encodeURIComponent(pdfRelPath)}&page=1`, { headers: roHeaders })
    expect(pdfPngRes.status).toBe(200)
    expect(pdfPngRes.headers.get('content-type')).toBe('image/png')
    expect(pdfPngRes.headers.get('cache-control')).toBe('private, no-store')
    expect(Buffer.from(await pdfPngRes.arrayBuffer())).toEqual(MINIMAL_PNG)

    // Synchronous exports carry private, no-store
    const exportRes = await fetch(`${base}/api/export`, { headers: roHeaders })
    expect(exportRes.status).toBe(200)
    expect(exportRes.headers.get('cache-control')).toBe('private, no-store')
    const rosterExportRes = await fetch(`${base}/api/roster/export`, { headers: roHeaders })
    expect(rosterExportRes.status).toBe(200)
    expect(rosterExportRes.headers.get('cache-control')).toBe('private, no-store')

    // difference-snapshots body-branching: read allowed for rest_readonly, create/retry -> 403
    const snapReadRes = await fetch(`${base}/api/roster/difference-snapshots`, {
      method: 'POST',
      headers: { ...roHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'read', jobId: '01J95000000000000000000001' }),
    })
    expect(snapReadRes.status).toBe(200)
    expect(await snapReadRes.json()).toMatchObject({ id: '01J95000000000000000000001', state: 'done' })

    const snapCreateDenied = await fetch(`${base}/api/roster/difference-snapshots`, {
      method: 'POST',
      headers: { ...roHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'create', clientRequestId: 'ro-denied-1' }),
    })
    expect(snapCreateDenied.status).toBe(403)

    const snapRetryDenied = await fetch(`${base}/api/roster/difference-snapshots`, {
      method: 'POST',
      headers: { ...roHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'retry', jobId: '01J95000000000000000000001' }),
    })
    expect(snapRetryDenied.status).toBe(403)

    // rest_readonly denied on writes, tus, and credentials
    expect((await fetch(`${base}/api/core/enterprises`, {
      method: 'POST',
      headers: { ...roHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Should Fail' }),
    })).status).toBe(403)
    expect((await fetch(`${base}/api/uploads`, {
      method: 'POST',
      headers: { ...roHeaders, 'tus-resumable': '1.0.0', 'upload-length': '4' },
    })).status).toBe(403)
    expect((await fetch(`${base}/api/settings/credentials`, { headers: roHeaders })).status).toBe(403)
    expect((await fetch(`${base}/api/settings/credentials`, { headers: { authorization: `Bearer ${restAuto1.key}` } })).status).toBe(403)

    // 7. Admin browser session: CSRF enforcement, credentials, tus, and sliding session renewal
    const signInRes = await fetch(`${base}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify({ email: 'admin@example.com', password: 'AdminPass#2026' }),
    })
    expect(signInRes.status).toBe(200)
    let sessionCookie = cookiePair(signInRes.headers.getSetCookie())
    const sessionWriteHeaders = () => ({
      cookie: sessionCookie,
      origin: base,
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
    })

    for (const headers of [roHeaders, { cookie: sessionCookie }]) {
      for (const [suffix, expected] of [
        ['', { batchId: 701, receiptId: 702, idempotencyKey: 'reviewed-receipt', summary: { written: 1 } }],
        ['/history', { total: 1, rows: [{ receiptId: 702, operation: 'commit', itemCount: 1 }] }],
        ['/items', { total: 1, rows: [{ index: 0, ok: true, kind: 'record_event', ref: 'fixture-row' }] }],
      ] as const) {
        const receipt = await fetch(`${base}/api/roster/import/receipts${suffix}?batchId=701`, { headers })
        expect(receipt.status).toBe(200)
        expect(await receipt.json()).toMatchObject(expected)
      }
    }
    for (const path of ['/api/files', '/api/file-library', '/api/sme-roster/files', '/api/files/101/maintenance']) {
      const metadata = await fetch(base + path, { headers: roHeaders })
      expect(metadata.status).toBe(200)
      expect(metadata.headers.get('cache-control')).toBe('private, no-store')
    }
    const metadataHead = await fetch(base + '/api/file-library', { method: 'HEAD', headers: roHeaders })
    expect(metadataHead.status).toBe(200)
    expect(metadataHead.headers.get('cache-control')).toBe('private, no-store')

    // Cross-origin session write -> 403 csrf_rejected
    const csrfBad = await fetch(`${base}/api/settings/credentials`, {
      method: 'PATCH',
      headers: { cookie: sessionCookie, origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ 'core.ocrToken': 'secret-ocr-1' }),
    })
    expect(csrfBad.status).toBe(403)
    expect(await csrfBad.json()).toMatchObject({ error: { code: 'csrf_rejected' } })

    // Same-origin session credentials PATCH + reveal
    const credPatch = await fetch(`${base}/api/settings/credentials`, {
      method: 'PATCH',
      headers: sessionWriteHeaders(),
      body: JSON.stringify({ 'core.ocrToken': 'secret-ocr-1' }),
    })
    expect(credPatch.status).toBe(200)
    const credReveal = await fetch(`${base}/api/settings/credentials/core.ocrToken/reveal`, {
      method: 'POST',
      headers: sessionWriteHeaders(),
      body: '{}',
    })
    expect(credReveal.status).toBe(200)
    expect(credReveal.headers.get('cache-control')).toBe('no-store')
    expect(await credReveal.json()).toEqual({ value: 'secret-ocr-1' })

    // tus OPTIONS origin check + session CSRF + API key upload
    const tusOptBad = await fetch(`${base}/api/uploads`, {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example' },
    })
    expect(tusOptBad.status).toBe(403)
    const tusOptOk = await fetch(`${base}/api/uploads`, {
      method: 'OPTIONS',
      headers: { origin: base },
    })
    expect(tusOptOk.status).toBe(204)
    expect(tusOptOk.headers.get('access-control-allow-origin')).toBe(base)

    const tusCrossOrigin = await fetch(`${base}/api/uploads`, {
      method: 'POST',
      headers: { cookie: sessionCookie, origin: 'https://evil.example', 'tus-resumable': '1.0.0', 'upload-length': '4' },
    })
    expect(tusCrossOrigin.status).toBe(403)

    const tusKeyCreate = await fetch(`${base}/api/uploads`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${restAuto1.key}`,
        'tus-resumable': '1.0.0',
        'upload-length': '4',
        'upload-metadata': [
          `source ${Buffer.from('jxj').toString('base64')}`,
          `kind ${Buffer.from('announcement').toString('base64')}`,
          `filename ${Buffer.from('upload-950.pdf').toString('base64')}`,
        ].join(','),
      },
    })
    expect(tusKeyCreate.status).toBe(201)

    // Sliding session renewal on a protected REST request
    query(`UPDATE business.auth_session SET updated_at = now() - interval '2 days', expires_at = now() + interval '5 days' WHERE user_id = '${adminId}'`)
    const renewedRes = await fetch(`${base}/api/core/enterprises`, { headers: { cookie: sessionCookie } })
    expect(renewedRes.status).toBe(200)
    const renewedCookies = renewedRes.headers.getSetCookie()
    expect(renewedCookies.length).toBeGreaterThan(0)
    sessionCookie = cookiePair(renewedCookies)

    // 8. Historical audit readback (Groups A/C/D) preserves legacy values with zero JSON.parse errors
    const legacyProfileHistory = await fetch(`${base}/api/roster/enterprises/10/profile-history`, { headers: roHeaders })
    expect(legacyProfileHistory.status).toBe(200)
    expect(await legacyProfileHistory.json()).toMatchObject({
      rows: [expect.objectContaining({ actor: { type: 'user', id: 'historical-clerk' } })],
    })
    const legacyAliasHistory = await fetch(`${base}/api/roster/enterprises/10/aliases/20/history`, { headers: roHeaders })
    expect(legacyAliasHistory.status).toBe(200)
    expect(await legacyAliasHistory.json()).toMatchObject({
      rows: [expect.objectContaining({ actor: '历史经办人张三' })],
    })
    const legacyEventAudit = await fetch(`${base}/api/roster/events/40/audit`, { headers: roHeaders })
    expect(legacyEventAudit.status).toBe(200)
    expect(await legacyEventAudit.json()).toMatchObject({
      rows: [expect.objectContaining({ actorType: 'user', actorId: 'historical-reviewer' })],
    })

    // 9. Trusted actor injection BEFORE preflight/hash/commit + idempotency + cross-key 409
    const auto1Headers = { authorization: `Bearer ${restAuto1.key}`, 'content-type': 'application/json' }
    const auto2Headers = { authorization: `Bearer ${restAuto2.key}`, 'content-type': 'application/json' }
    const expectedKey1Struct = { type: 'agent', id: `admin:${adminId}:key:${restAuto1.id}` }
    const expectedKey1Text = `admin:${adminId}:key:${restAuto1.id}`
    const expectedSessionStruct = { type: 'user', id: `admin:${adminId}` }
    const expectedSessionText = `admin:${adminId}`

    // Group A: enterprise_fact_revision preflight -> commit + replay + cross-keyId 409
    const factsRead = await (await fetch(`${base}/api/roster/enterprises/10/facts`, { headers: roHeaders })).json() as { version: string }
    const factReq = {
      action: 'assert',
      expectedVersion: factsRead.version,
      idempotencyKey: 'fact-idem-950-1',
      actor: { type: 'user', id: 'spoofed-client-actor' },
      basis: '受控测试事实',
      fact: {
        kind: 'moved_in',
        source: { reference: '甬经信测试文', statement: '迁入宁波市' },
        observed: { precision: 'day', value: '2026-01-01' },
        effective: { precision: 'day', value: '2026-01-01' },
        city: '宁波市',
      },
    }
    const factPreflight = await fetch(`${base}/api/roster/enterprises/10/facts/preflight`, {
      method: 'POST',
      headers: auto1Headers,
      body: JSON.stringify(factReq),
    })
    expect(factPreflight.status).toBe(200)
    const factPlan = await factPreflight.json() as { planHash: string }
    expect(factPlan.planHash).toMatch(/^[a-f0-9]{64}$/)

    const factCommit = await fetch(`${base}/api/roster/enterprises/10/facts/commit`, {
      method: 'POST',
      headers: auto1Headers,
      body: JSON.stringify({ request: factReq, planHash: factPlan.planHash }),
    })
    expect(factCommit.status).toBe(200)
    const factCommitted = await factCommit.json() as { factId: number; version: string }
    expect(factCommitted.factId).toBeGreaterThan(0)

    // Verify stored Group A actor is the trusted API key actor, NOT spoofed-client-actor
    const storedFactActor = JSON.parse(query(`SELECT actor FROM business.enterprise_fact_revision WHERE enterprise_id = 10 ORDER BY id DESC LIMIT 1`))
    expect(storedFactActor).toEqual(expectedKey1Struct)

    // Same principal + same idempotencyKey -> idempotent replay (200) returns original receipt
    const factReplay = await fetch(`${base}/api/roster/enterprises/10/facts/commit`, {
      method: 'POST',
      headers: auto1Headers,
      body: JSON.stringify({ request: factReq, planHash: factPlan.planHash }),
    })
    expect(factReplay.status).toBe(200)
    expect(await factReplay.json()).toMatchObject({ factId: factCommitted.factId, version: factCommitted.version })

    // Different API keyId reusing same idempotencyKey -> 409 conflict
    const factCrossKeyPreflight = await fetch(`${base}/api/roster/enterprises/10/facts/preflight`, {
      method: 'POST',
      headers: auto2Headers,
      body: JSON.stringify(factReq),
    })
    const factCrossKeyCommit = await fetch(`${base}/api/roster/enterprises/10/facts/commit`, {
      method: 'POST',
      headers: auto2Headers,
      body: JSON.stringify({ request: factReq, planHash: factPlan.planHash }),
    })
    expect(factCrossKeyPreflight.status).toBe(409)
    expect(factCrossKeyCommit.status).toBe(409)

    // Group B: title_cycle_disposition_revision (audit.actor) with browser session
    const dispCurrent = await (await fetch(`${base}/api/roster/title-cycle-dispositions/current?enterpriseIds=10`, { headers: roHeaders })).json() as { version: string }
    const dispReq = {
      idempotencyKey: 'disp-idem-950-1',
      expectedVersion: dispCurrent.version,
      actor: { type: 'agent', id: 'spoofed-disp-actor' },
      basis: '受控周期处置',
      operations: [{
        action: 'assert',
        enterpriseId: 10,
        fact: {
          kind: 'not_applied',
          source: { fileId: 101, sha256: pdfSha, reference: '附件1', statement: '企业未申报' },
          cycle: { eventId: 40, revision: 1 },
          observed: { precision: 'day', value: '2026-01-01' },
          effective: { precision: 'day', value: '2026-01-01' },
          effectiveBasis: '公告日',
        },
      }],
    }
    const dispPreflight = await fetch(`${base}/api/roster/title-cycle-dispositions/preflight`, {
      method: 'POST',
      headers: sessionWriteHeaders(),
      body: JSON.stringify(dispReq),
    })
    expect(dispPreflight.status).toBe(200)
    const dispPlan = await dispPreflight.json() as { planHash: string }
    const dispCommit = await fetch(`${base}/api/roster/title-cycle-dispositions/commit`, {
      method: 'POST',
      headers: sessionWriteHeaders(),
      body: JSON.stringify({ request: dispReq, planHash: dispPlan.planHash }),
    })
    expect(dispCommit.status).toBe(200)
    const storedDispAudit = JSON.parse(query(`SELECT audit FROM business.title_cycle_disposition_revision WHERE enterprise_id = 10 ORDER BY revision DESC LIMIT 1`))
    expect(storedDispAudit.actor).toEqual(expectedSessionStruct)

    // Group C: event_correction_audit (actor_type, actor_id)
    const evtReq = {
      idempotencyKey: 'evt-idem-950-1',
      sourceIdentity: 'test-src-950',
      actor: { type: 'user', id: 'spoofed-evt-actor' },
      basis: '核对更正批次',
      operations: [{
        eventId: 40,
        recordId: 30,
        enterpriseId: 10,
        expectedRevision: 1,
        patch: { batchSeq: 2 },
      }],
    }
    const evtPreflight = await fetch(`${base}/api/roster/events/corrections/preflight`, {
      method: 'POST',
      headers: auto1Headers,
      body: JSON.stringify(evtReq),
    })
    expect(evtPreflight.status).toBe(200)
    const evtPlan = await evtPreflight.json() as { planHash: string }
    const evtCommit = await fetch(`${base}/api/roster/events/corrections/commit`, {
      method: 'POST',
      headers: auto1Headers,
      body: JSON.stringify({ request: evtReq, planHash: evtPlan.planHash }),
    })
    expect(evtCommit.status).toBe(200)
    expect(query(`SELECT actor_type || '|' || actor_id FROM business.event_correction_audit WHERE source_identity = 'test-src-950'`))
      .toBe(`agent|${expectedKey1Text}`)

    // Group D: enterprise_alias_audit & enterprise_indicator_adoption (plain text actor)
    const aliasPatch = await fetch(`${base}/api/roster/enterprises/10/aliases/20`, {
      method: 'PATCH',
      headers: auto1Headers,
      body: JSON.stringify({
        action: 'confirm',
        expectedVersion: 1,
        actor: 'spoofed-alias-actor',
        basis: '核对确认曾用名',
        idempotencyKey: 'alias-idem-950-1',
      }),
    })
    expect(aliasPatch.status).toBe(200)
    expect(query(`SELECT actor FROM business.enterprise_alias_audit WHERE idempotency_key = 'alias-idem-950-1'`))
      .toBe(expectedKey1Text)

    const adoptPost = await fetch(`${base}/api/economic-indicators/adoptions`, {
      method: 'POST',
      headers: sessionWriteHeaders(),
      body: JSON.stringify({
        valueId: 60,
        predecessorId: null,
        actor: 'spoofed-indicator-actor',
        reason: '采用2024审计报告',
      }),
    })
    expect(adoptPost.status).toBe(201)
    expect(query(`SELECT actor FROM business.enterprise_indicator_adoption WHERE value_id = 60`))
      .toBe(expectedSessionText)

    // 10. Revoking API key immediately yields 401 on business, file download, PDF page PNG, and tus
    expect((await runCli(['revoke-api-key', '--id', restReadonly.id], cliEnv)).status).toBe(0)
    expect((await fetch(`${base}/api/core/enterprises`, { headers: roHeaders })).status).toBe(401)
    expect((await fetch(`${base}/api/files/${pdfRelPath}`, { headers: roHeaders })).status).toBe(401)
    expect((await fetch(`${base}/api/pdf-pages?file=${encodeURIComponent(pdfRelPath)}&page=1`, { headers: roHeaders })).status).toBe(401)

    await server.stop()
    server = undefined

    // 11. Read-only deployment (NUXT_DB_READONLY=1): login + reads succeed, writes rejected
    roServer = await startBuiltServer({
      dir,
      directoryUrl: fixture.url,
      authUrl: fixture.url,
      readOnly: true,
    })
    const roBase = roServer.baseUrl
    const roSignIn = await fetch(`${roBase}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: roBase },
      body: JSON.stringify({ email: 'admin@example.com', password: 'AdminPass#2026' }),
    })
    expect(roSignIn.status).toBe(200)
    const roCookie = cookiePair(roSignIn.headers.getSetCookie())
    const roSessionWrite = { cookie: roCookie, origin: roBase, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }

    expect((await fetch(`${roBase}/api/core/enterprises`, { headers: { cookie: roCookie } })).status).toBe(200)
    expect((await fetch(`${roBase}/api/files/101`, { headers: { cookie: roCookie } })).status).toBe(200)
    expect((await fetch(`${roBase}/api/pdf-pages?file=${encodeURIComponent(pdfRelPath)}&page=1`, { headers: { cookie: roCookie } })).status).toBe(200)
    expect((await fetch(`${roBase}/api/settings/credentials`, { headers: { cookie: roCookie } })).status).toBe(200)
    await writeFile(join(filesDir, 'readonly-render.pdf'), minimalPdf({ pages: 1 }))
    const render = await fetch(`${roBase}/api/pdf-pages`, {
      method: 'POST', headers: roSessionWrite, body: JSON.stringify({ file: 'readonly-render.pdf', dpi: 72 }),
    })
    expect(render.status).toBe(503)
    expect(existsSync(join(filesDir, '.readonly-render.pdf.pages'))).toBe(false)
    expect((await fetch(`${roBase}/api/roster/difference-snapshots`, {
      method: 'POST',
      headers: roSessionWrite,
      body: JSON.stringify({ action: 'read', jobId: '01J95000000000000000000001' }),
    })).status).toBe(200)

    const beforeCount = query('SELECT count(*) FROM business.enterprise')
    expect((await fetch(`${roBase}/api/core/enterprises`, {
      method: 'POST',
      headers: roSessionWrite,
      body: JSON.stringify({ name: 'ReadOnly Must Fail' }),
    })).status).toBe(503)
    expect((await fetch(`${roBase}/api/uploads`, {
      method: 'POST',
      headers: { cookie: roCookie, origin: roBase, 'sec-fetch-site': 'same-origin', 'tus-resumable': '1.0.0', 'upload-length': '4' },
    })).status).toBe(503)
    expect((await fetch(`${roBase}/api/settings/credentials`, {
      method: 'PATCH',
      headers: roSessionWrite,
      body: JSON.stringify({ 'core.ocrToken': 'ro-fail' }),
    })).status).toBe(503)
    expect(query('SELECT count(*) FROM business.enterprise')).toBe(beforeCount)
  } finally {
    await roServer?.stop()
    await server?.stop()
    fixture.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)
