import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { MCP_PROTOCOL_VERSIONS } from '../../../layers/core/lib/logging/contract'
import { MCP_REGISTERED_TOOLS } from '../../../server/mcp-access-policy'
import { issueFixtureApiKey } from '../../support/admin-auth'
import type { AuthApiKeyPreset } from '../../../layers/core/server/utils/auth-contract'
import { listAllMcpTools } from '../../support/mcp-tools'
import { minimalPdf } from '../../support/minimal-pdf'
import { nativeAppAdapter } from '../../support/native-app'

const ROOT = resolve(import.meta.dirname, '../../..')
const CLI_PATH = join(ROOT, 'scripts/admin-auth.mjs')
const dir = mkdtempSync(join(tmpdir(), 'mcp-authz-app-'))
const legacyToken = 'legacy-shared-mcp-secret-must-not-work'
const app = nativeAppAdapter({
  dir,
  token: '',
  launch: ({ cwd, port }) => ({
    args: [join(cwd, '.output/server/index.mjs')],
    env: {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      NUXT_PUBLIC_SITE_URL: `http://127.0.0.1:${port}`,
      NUXT_MCP_TOKEN: legacyToken,
    },
  }),
})
const version = '2026-07-28'

interface IssuedKey {
  id: string
  key: string
}

let adminId = ''
let sessionCookie = ''
let mcpReadonlyKey: IssuedKey
let mcpIngestionKey1: IssuedKey
let mcpIngestionKey2: IssuedKey
let restReadonlyKey: IssuedKey
let opsLogsReadKey: IssuedKey

function runAdminCli(args: string[], password?: string): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise(resolvePromise => {
    let pwPath: string | undefined
    let pwFd: number | undefined
    const finalArgs = [...args]
    const stdio: Array<'ignore' | 'pipe' | number> = ['ignore', 'pipe', 'pipe']
    if (password !== undefined) {
      pwPath = join(dir, `pw-${Math.random().toString(36).slice(2)}.txt`)
      writeFileSync(pwPath, password + '\n', { mode: 0o600 })
      pwFd = openSync(pwPath, 'r')
      stdio.push(pwFd)
      finalArgs.push('--password-fd', '3')
    }
    const child = spawn(process.execPath, [CLI_PATH, ...finalArgs], {
      cwd: ROOT,
      env: {
        ...process.env,
        NUXT_POSTGRES_DIRECTORY_URL: app.postgresUrl,
        NUXT_POSTGRES_AUTH_URL: app.postgresUrl,
        NUXT_POSTGRES_LOG_URL: app.postgresUrl,
        NUXT_POSTGRES_LOG_SCHEMA: 'runtime_logs',
        NUXT_BETTER_AUTH_SECRET: 'synthetic-app-auth-test-secret-must-be-at-least-32-chars',
      },
      stdio,
    })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', chunk => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', chunk => { stderr += chunk.toString('utf8') })
    child.on('close', code => {
      if (pwFd !== undefined) closeSync(pwFd)
      if (pwPath) rmSync(pwPath, { force: true })
      resolvePromise({ status: code ?? 1, stdout, stderr })
    })
  })
}

function issuePresetKey(name: string, preset: AuthApiKeyPreset): Promise<IssuedKey> {
  const origin = app.url('')
  return issueFixtureApiKey(origin, preset, name, {
    cookie: sessionCookie,
    headers: { cookie: sessionCookie, origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
  })
}

beforeAll(async () => {
  await app.start()
  const boot = await runAdminCli(['bootstrap', '--email', 'mcp-admin@local.test', '--name', 'MCP Admin'], 'SyntheticPass!2026')
  expect(boot.status, boot.stderr || boot.stdout).toBe(0)
  const bootJson = JSON.parse(boot.stdout)
  adminId = bootJson.userId ?? bootJson.id
  expect(adminId).toBeTruthy()

  const signIn = await fetch(app.url('/api/auth/sign-in/email'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: app.url('') },
    body: JSON.stringify({ email: 'mcp-admin@local.test', password: 'SyntheticPass!2026' }),
  })
  expect(signIn.status).toBe(200)
  const setCookies = signIn.headers.getSetCookie?.() ?? []
  sessionCookie = setCookies.map(c => c.split(';', 1)[0]!).join('; ')
  expect(sessionCookie).toContain('better-auth.session_token=')

  mcpReadonlyKey = await issuePresetKey('ro-key', 'mcp_readonly')
  mcpIngestionKey1 = await issuePresetKey('ing-key-1', 'mcp_ingestion')
  mcpIngestionKey2 = await issuePresetKey('ing-key-2', 'mcp_ingestion')
  restReadonlyKey = await issuePresetKey('rest-ro-key', 'rest_readonly')
  opsLogsReadKey = await issuePresetKey('logs-ro-key', 'ops_logs_read')
}, 60_000)

afterAll(async () => {
  try {
    await app.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

type RequestOptions = {
  name?: string
  arguments?: Record<string, unknown>
  cursor?: string
  token?: string
  xApiKey?: string
  cookie?: string
  origin?: string
  selectedTools?: string
  rawHeaders?: Record<string, string>
}

async function rawModernRpc(endpoint: string, method: string, options: RequestOptions = {}) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': version,
      'Mcp-Method': method,
      ...(options.name && { 'Mcp-Name': options.name }),
      ...(options.token && { authorization: `Bearer ${options.token}` }),
      ...(options.xApiKey && { 'x-api-key': options.xApiKey }),
      ...(options.cookie && { cookie: options.cookie }),
      ...(options.origin && { origin: options.origin }),
      ...(options.selectedTools && { 'X-MCP-Tools': options.selectedTools }),
      ...options.rawHeaders,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params: {
        _meta: {
          'io.modelcontextprotocol/protocolVersion': version,
          'io.modelcontextprotocol/clientInfo': { name: 'discovery-test', version: '1' },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
        ...(options.name && { name: options.name, arguments: options.arguments ?? {} }),
        ...(options.cursor && { cursor: options.cursor }),
      },
    }),
  })
  const text = await response.text()
  const data = response.headers.get('content-type')?.includes('text/event-stream')
    ? text.split(/\r?\n/).filter(line => line.startsWith('data: ')).at(-1)?.slice(6)
    : text
  let parsed: any = null
  try { parsed = data ? JSON.parse(data) : null } catch { parsed = null }
  return { status: response.status, headers: response.headers, text, body: parsed }
}

async function modernRpc(endpoint: string, method: string, options: RequestOptions = {}) {
  const res = await rawModernRpc(endpoint, method, options)
  expect(res.status, `${res.text}\n${app.output}`).toBe(200)
  expect(res.body.error).toBeUndefined()
  expect(res.body).toMatchObject({ jsonrpc: '2.0', id: 1 })
  expect(res.body.result?.resultType).toBe('complete')
  return res.body.result
}

async function listToolNames(options: Pick<RequestOptions, 'token' | 'cookie' | 'origin' | 'selectedTools'>) {
  const { tools } = await listAllMcpTools<{ tools: { name: string }[]; nextCursor?: string }>(({ cursor }) =>
    modernRpc(app.url('/mcp'), 'tools/list', { ...options, cursor }))
  return tools.map(tool => tool.name)
}

it('keeps discovery card clean, rejects anonymous/legacy/rest/conflicting credentials on /mcp, and succeeds for authenticated MCP principals', async () => {
  const catalog = await fetch(app.url('/.well-known/ai-catalog.json'))
  expect(catalog.status).toBe(200)
  expect(catalog.headers.get('content-type')).toContain('application/ai-catalog+json')
  const { entries } = await catalog.json()
  const entry = entries.find((item: { url: string }) => item.url === app.url('/mcp/server-card'))
  expect(entry).toMatchObject({ type: 'application/mcp-server-card+json' })

  const card = await fetch(entry.url)
  expect(card.status).toBe(200)
  const metadata = await card.json()
  expect(metadata.remotes).toEqual([{ type: 'streamable-http', url: app.url('/mcp') }])
  const endpoint = metadata.remotes[0].url

  // Anonymous on /mcp -> 401 with WWW-Authenticate: Bearer realm="mcp"
  for (const method of ['server/discover', 'tools/list', 'resources/list', 'resources/templates/list', 'prompts/list']) {
    const anon = await rawModernRpc(endpoint, method)
    expect(anon.status, method).toBe(401)
    expect(anon.headers.get('www-authenticate')).toBe('Bearer realm="mcp"')
    expect(anon.headers.get('cache-control')).toBe('no-store')
  }

  // Legacy shared NUXT_MCP_TOKEN -> 401 (one-shot cutover, zero fallback)
  const legacyBearer = await rawModernRpc(endpoint, 'tools/list', { token: legacyToken })
  expect(legacyBearer.status).toBe(401)
  const legacyHeader = await rawModernRpc(endpoint, 'tools/list', { rawHeaders: { 'x-mcp-token': legacyToken } })
  expect(legacyHeader.status).toBe(401)

  // REST-only key on /mcp -> 403
  const restOnMcp = await rawModernRpc(endpoint, 'tools/list', { token: restReadonlyKey.key })
  expect(restOnMcp.status).toBe(403)

  // Conflicting Authorization + X-API-Key -> 400 ambiguous_credentials
  const conflict = await rawModernRpc(endpoint, 'tools/list', {
    token: mcpReadonlyKey.key,
    xApiKey: mcpIngestionKey1.key,
  })
  expect(conflict.status).toBe(400)
  expect(conflict.body.error.code).toBe('ambiguous_credentials')

  // Authenticated discovery & read tool call
  const discovery = await modernRpc(endpoint, 'server/discover', { token: mcpReadonlyKey.key })
  expect(discovery).toMatchObject({
    supportedVersions: expect.arrayContaining([version]),
    capabilities: { tools: {} },
    _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'spztx-roster-board' } },
  })
  const historicalVersions = ['2024-11-05', '2024-10-07']
  expect(new Set(MCP_PROTOCOL_VERSIONS)).toEqual(new Set([...discovery.supportedVersions, ...historicalVersions]))

  const result = await modernRpc(endpoint, 'tools/call', { name: 'get_platform_capabilities', token: mcpReadonlyKey.key })
  expect(result.isError).not.toBe(true)
  expect(JSON.parse(result.content[0].text)).toMatchObject({ credentialInput: false, limits: { maxPageSize: 50 } })
})

it('filters all paginated tools/list pages by principal permissions and enforces execution-time parity, parameter branches, and session-only tools', async () => {
  const sessionNames = await listToolNames({ cookie: sessionCookie, origin: app.url('') })
  const ingestionNames = await listToolNames({ token: mcpIngestionKey1.key })
  const readonlyNames = await listToolNames({ token: mcpReadonlyKey.key })
  const logsNames = await listToolNames({ token: opsLogsReadKey.key })

  expect(sessionNames.sort()).toEqual([...MCP_REGISTERED_TOOLS].sort())
  expect(sessionNames).toHaveLength(78)
  expect(ingestionNames).toHaveLength(73)
  expect(readonlyNames).toHaveLength(45)
  expect(logsNames.sort()).toEqual(['get_runtime_log', 'get_runtime_log_policy', 'list_runtime_logs'])

  // x-mcp-tools intersection excludes unauthorized tools
  expect(await listToolNames({ token: mcpReadonlyKey.key, selectedTools: 'clear_runtime_logs' })).toEqual([])
  expect(await listToolNames({ token: mcpReadonlyKey.key, selectedTools: 'clear_runtime_logs,get_platform_capabilities' })).toEqual(['get_platform_capabilities'])

  // Parameter branch: difference_snapshot
  const snapReadAllowed = await rawModernRpc(app.url('/mcp'), 'tools/call', {
    name: 'difference_snapshot',
    arguments: { action: 'read' },
    token: mcpReadonlyKey.key,
  })
  expect(snapReadAllowed.status).toBe(200)

  for (const action of ['create', 'retry']) {
    const denied = await rawModernRpc(app.url('/mcp'), 'tools/call', {
      name: 'difference_snapshot',
      arguments: { action },
      token: mcpReadonlyKey.key,
    })
    expect(denied.status, action).toBe(403)
  }

  // Parameter branch: get_roster_evidence / get_official_event
  const evidenceDeniedForLogsKey = await rawModernRpc(app.url('/mcp'), 'tools/call', {
    name: 'get_roster_evidence',
    arguments: { id: 1, official: 'latest' },
    token: opsLogsReadKey.key,
  })
  expect(evidenceDeniedForLogsKey.status).toBe(403)

  const eventDeniedForLogsKey = await rawModernRpc(app.url('/mcp'), 'tools/call', {
    name: 'get_official_event',
    arguments: { eventId: 1, official: 'latest' },
    token: opsLogsReadKey.key,
  })
  expect(eventDeniedForLogsKey.status).toBe(403)

  // Session-only log admin tools: API keys rejected with 403, browser session allowed
  for (const key of [mcpReadonlyKey.key, mcpIngestionKey1.key, opsLogsReadKey.key]) {
    const deniedPolicy = await rawModernRpc(app.url('/mcp'), 'tools/call', {
      name: 'set_runtime_log_policy',
      arguments: { retentionDays: 7, maxBytes: 10485760 },
      token: key,
    })
    expect(deniedPolicy.status).toBe(403)
  }
  const sessionPolicy = await rawModernRpc(app.url('/mcp'), 'tools/call', {
    name: 'set_runtime_log_policy',
    arguments: { retentionDays: 14, maxBytes: 10485760 },
    cookie: sessionCookie,
    origin: app.url(''),
  })
  expect(sessionPolicy.status).toBe(200)

  // Receipt field validation error preserved after authz
  const validationErr = await modernRpc(app.url('/mcp'), 'tools/call', {
    name: 'list_roster_import_items',
    arguments: { batchId: 1, pageSize: 51 },
    token: mcpReadonlyKey.key,
  })
  expect(validationErr).toMatchObject({
    resultType: 'complete',
    isError: true,
    content: [{
      type: 'text',
      text: 'MCP error -32602: Input validation error: Invalid arguments for tool list_roster_import_items: Too big: expected number to be <=50 at pageSize',
    }],
  })
})

it('enforces per-item batch authz, permission-bound cursors on downgrade/revocation, and single-request quota counting', async () => {
  const readCount = async (keyId: string) => {
    const res = await app.db.execute(sql`SELECT request_count FROM business.auth_api_key WHERE id = ${keyId}`)
    return Number((res.rows[0] as { request_count: number }).request_count)
  }

  // Quota counting: 1 HTTP tools/call = +1 request_count
  const beforeSingle = await readCount(mcpReadonlyKey.id)
  await modernRpc(app.url('/mcp'), 'tools/call', { name: 'get_platform_capabilities', token: mcpReadonlyKey.key })
  expect(await readCount(mcpReadonlyKey.id)).toBe(beforeSingle + 1)

  // JSON-RPC batch [allowed read, forbidden write] -> 403, and still only +1 request_count
  const beforeBatch = await readCount(mcpReadonlyKey.id)
  const batchRes = await fetch(app.url('/mcp'), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${mcpReadonlyKey.key}`,
    },
    body: JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_platform_capabilities', arguments: {} } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'difference_snapshot', arguments: { action: 'create' } } },
    ]),
  })
  expect(batchRes.status).toBe(403)
  expect(await readCount(mcpReadonlyKey.id)).toBe(beforeBatch + 1)

  // Cursor fingerprint binding on downgrade & revocation using mcpIngestionKey2
  const page1 = await modernRpc(app.url('/mcp'), 'tools/list', { token: mcpIngestionKey2.key })
  expect(page1.tools).toHaveLength(50)
  expect(page1.nextCursor).toMatch(/^v1\.50\.[a-f0-9]{16}$/)

  // Downgrade key2 in DB to mcp_readonly
  await app.db.execute(sql`
    UPDATE business.auth_api_key
    SET permissions = ${JSON.stringify({ surface: ['mcp'], business: ['read'], files: ['read'], jobs: ['read'] })}
    WHERE id = ${mcpIngestionKey2.id}
  `)
  const downgradedPage2 = await rawModernRpc(app.url('/mcp'), 'tools/list', {
    token: mcpIngestionKey2.key,
    cursor: page1.nextCursor,
  })
  expect(downgradedPage2.status).toBe(400)
  expect(downgradedPage2.body.error.data.code).toBe('invalid_cursor')

  // Revoke key2 -> reusing old cursor immediately returns 401
  const revoke = await runAdminCli(['revoke-api-key', '--id', mcpIngestionKey2.id])
  expect(revoke.status, revoke.stderr || revoke.stdout).toBe(0)
  const revokedPage2 = await rawModernRpc(app.url('/mcp'), 'tools/list', {
    token: mcpIngestionKey2.key,
    cursor: page1.nextCursor,
  })
  expect(revokedPage2.status).toBe(401)
  expect(revokedPage2.headers.get('www-authenticate')).toBe('Bearer realm="mcp"')
})

it('injects trusted principal actor before preflight/hash/commit across audit formats and works with standard MCP SDK client', async () => {
  // Seed a real PDF file for Group A (save_parse_result legacy path) and Group D (update_file)
  const relPath = 'jxj/announcement/2026/1/mcp-actor-test.pdf'
  const pdf = minimalPdf({ pages: 1 })
  mkdirSync(join(dir, 'files/jxj/announcement/2026/1'), { recursive: true })
  writeFileSync(join(dir, 'files', relPath), pdf)
  const sha256 = createHash('sha256').update(pdf).digest('hex')
  const inserted = await app.db.execute(sql`
    INSERT INTO business.stored_file (rel_path, filename, ext, bytes, sha256, removed_at, created_at)
    VALUES (${relPath}, 'mcp-actor-test.pdf', 'pdf', ${pdf.length}, ${sha256}, NULL, '2026-12-06')
    RETURNING id
  `)
  const fileId = Number((inserted.rows[0] as { id: number }).id)
  await app.db.execute(sql`
    INSERT INTO business.roster_file_classification (file_id, source, kind, year, batch, title_code, parse_state)
    VALUES (${fileId}, 'jxj', 'announcement', 2026, 1, 'specialized_sme', 'unparsed')
  `)

  // Group A: legacy save_parse_result writes trusted structured actor (NOT legacy-adapter:save_parse_result)
  const saveParseRes = await modernRpc(app.url('/mcp'), 'tools/call', {
    name: 'save_parse_result',
    arguments: { fileId, parseState: 'parsed' },
    token: mcpIngestionKey1.key,
  })
  expect(saveParseRes.isError, JSON.stringify(saveParseRes)).not.toBe(true)
  const parseAudit = await app.db.execute(sql`
    SELECT actor FROM business.file_parse_audit_105 WHERE file_id = ${fileId} ORDER BY id DESC LIMIT 1
  `)
  expect(JSON.parse((parseAudit.rows[0] as { actor: string }).actor)).toEqual({
    type: 'agent',
    id: `admin:${adminId}:key:${mcpIngestionKey1.id}`,
  })

  // Group D: update_file overwrites forged actor with trusted text actor, preserves same-principal idempotency, and triggers 409 for cross-principal replay
  const extraIngKey = await issuePresetKey('ing-key-3', 'mcp_ingestion')
  const updateArgs = {
    fileId,
    expectedRevision: 0,
    idempotencyKey: 'mcp-update-idem-1',
    actor: 'forged-client-actor',
    basis: 'synthetic test display name update',
    patch: { displayName: '合成测试文件.pdf' },
  }
  await modernRpc(app.url('/mcp'), 'tools/call', {
    name: 'update_file',
    arguments: updateArgs,
    token: mcpIngestionKey1.key,
  })
  const fileAudit = await app.db.execute(sql`
    SELECT actor FROM business.file_maintenance_audit WHERE file_id = ${fileId} ORDER BY id DESC LIMIT 1
  `)
  expect((fileAudit.rows[0] as { actor: string }).actor).toBe(`admin:${adminId}:key:${mcpIngestionKey1.id}`)

  // Same key replay -> idempotent success
  await modernRpc(app.url('/mcp'), 'tools/call', {
    name: 'update_file',
    arguments: updateArgs,
    token: mcpIngestionKey1.key,
  })

  // Different key reusing same idempotencyKey -> conflict error (server-injected actor differs in requestHash)
  const crossKeyReplay = await rawModernRpc(app.url('/mcp'), 'tools/call', {
    name: 'update_file',
    arguments: updateArgs,
    token: extraIngKey.key,
  })
  expect(
    crossKeyReplay.status === 409 || (crossKeyReplay.status === 200 && crossKeyReplay.body?.result?.isError === true),
    JSON.stringify(crossKeyReplay.body),
  ).toBe(true)
  if (crossKeyReplay.status === 200) {
    expect(crossKeyReplay.body.result.content[0].text).toMatch(/冲突|idempotency|幂等/i)
  }

  // Cross-surface REST URL boundary (ADR §5.3): MCP-only key -> 403 on returned REST URLs; session / rest_readonly -> 200; revoked -> 401
  const fileMeta = await modernRpc(app.url('/mcp'), 'tools/call', {
    name: 'get_file',
    arguments: { fileId },
    token: mcpReadonlyKey.key,
  })
  expect(fileMeta.isError).not.toBe(true)
  const fileUrl = app.url(`/api/files/${fileId}`)
  const pdfPagesUrl = app.url(`/api/pdf-pages?fileId=${fileId}`)
  const pageImages = await modernRpc(app.url('/mcp'), 'tools/call', {
    name: 'list_page_images',
    arguments: { fileId },
    token: mcpReadonlyKey.key,
  })
  expect(pageImages.isError).not.toBe(true)

  expect((await fetch(fileUrl, { headers: { authorization: `Bearer ${mcpReadonlyKey.key}` } })).status).toBe(403)
  expect((await fetch(pdfPagesUrl, { headers: { authorization: `Bearer ${mcpReadonlyKey.key}` } })).status).toBe(403)
  expect((await fetch(fileUrl, { headers: { cookie: sessionCookie } })).status).toBe(200)
  expect((await fetch(pdfPagesUrl, { headers: { cookie: sessionCookie } })).status).toBe(200)

  const tempRestRo = await issuePresetKey('temp-rest-ro', 'rest_readonly')
  expect((await fetch(fileUrl, { headers: { authorization: `Bearer ${tempRestRo.key}` } })).status).toBe(200)
  expect((await fetch(pdfPagesUrl, { headers: { authorization: `Bearer ${tempRestRo.key}` } })).status).toBe(200)
  const revokeRest = await runAdminCli(['revoke-api-key', '--id', tempRestRo.id])
  expect(revokeRest.status, revokeRest.stderr || revokeRest.stdout).toBe(0)
  expect((await fetch(fileUrl, { headers: { authorization: `Bearer ${tempRestRo.key}` } })).status).toBe(401)
  expect((await fetch(pdfPagesUrl, { headers: { authorization: `Bearer ${tempRestRo.key}` } })).status).toBe(401)

  // Same principal (admin session) across MCP and REST replays identically; different principal conflicts (409)
  const sessionUpdateArgs = {
    fileId,
    expectedRevision: 1,
    idempotencyKey: 'cross-surface-session-update-1',
    actor: 'forged-client-actor',
    basis: 'cross-surface same-principal replay',
    patch: { displayName: '跨面同主体文件.pdf' },
  }
  const mcpSessionUpdate = await modernRpc(app.url('/mcp'), 'tools/call', {
    name: 'update_file',
    arguments: sessionUpdateArgs,
    cookie: sessionCookie,
    origin: app.url(''),
  })
  expect(mcpSessionUpdate.isError).not.toBe(true)
  const restSessionReplay = await fetch(app.url(`/api/files/${fileId}`), {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      cookie: sessionCookie,
      origin: app.url(''),
      'sec-fetch-site': 'same-origin',
    },
    body: JSON.stringify({
      expectedRevision: 1,
      idempotencyKey: 'cross-surface-session-update-1',
      actor: 'another-forged-actor',
      basis: 'cross-surface same-principal replay',
      displayName: '跨面同主体文件.pdf',
    }),
  })
  expect(restSessionReplay.status).toBe(200)
  const restAutoKey = await issuePresetKey('rest-auto-conflict', 'rest_automation')
  const restDifferentPrincipal = await fetch(app.url(`/api/files/${fileId}`), {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${restAutoKey.key}`,
    },
    body: JSON.stringify({
      expectedRevision: 1,
      idempotencyKey: 'cross-surface-session-update-1',
      actor: 'another-forged-actor',
      basis: 'cross-surface same-principal replay',
      displayName: '跨面同主体文件.pdf',
    }),
  })
  expect(restDifferentPrincipal.status).toBe(409)

  // Standard @modelcontextprotocol/sdk Client handshake + full paginated listTools + callTool
  const transport = new StreamableHTTPClientTransport(new URL(app.url('/mcp')), {
    requestInit: {
      headers: { authorization: `Bearer ${mcpReadonlyKey.key}` },
    },
  })
  const client = new Client({ name: 'sdk-e2e-test', version: '1.0.0' })
  await client.connect(transport)
  try {
    const listed = await listAllMcpTools(({ cursor }) => client.listTools(cursor ? { cursor } : undefined))
    expect(listed.tools).toHaveLength(45)
    const cap = await client.callTool({ name: 'get_platform_capabilities', arguments: {} })
    const textBlock = (cap.content as Array<{ type: string; text?: string }>)[0]
    expect(JSON.parse(textBlock!.text!)).toMatchObject({ credentialInput: false })
  } finally {
    await client.close()
  }
})
