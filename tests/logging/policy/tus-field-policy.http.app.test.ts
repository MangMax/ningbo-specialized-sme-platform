import pg from 'pg'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { registerFixtureAdmin, signInFixtureAdmin } from '../../support/admin-auth'
import { type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { businessDigest } from '../fixtures/business-state'
import { hashBuiltServer } from '../fixtures/build-artifact'
import { LOG_LEVELS } from '../../../layers/core/lib/logging/contract'
import { LOG_FIELD_PROFILES } from '../../../layers/core/lib/logging/field-controls'
import { spawnCompiledApp, reserveLoopbackPort, stopOwnedChild, waitForHttp } from '../../support/owned-process.mjs'

// Only this checkout's already-built artifact; caller records its frozen tree.
// No production TUS callback, request hook, storage or logger is replaced.
const root = mkdtempSync(join(tmpdir(), 'tus-field-http-'))
const files = join(root, 'files'), incoming = join(root, 'incoming')
const payload = Buffer.from('PRIVATE_TUS_FIELD_BYTES_180\n'), token = 'synthetic-tus-field-api', mcpToken = 'synthetic-tus-field-mcp'
const api = { authorization: `Bearer ${token}` }, base = { retentionDays: 7, maxBytes: 536870912 }
const fields = ['tus.method', 'tus.uploadId', 'tus.size', 'tus.offset'] as const
let runtime: Awaited<ReturnType<typeof postgresRuntimeFixture>>
let child: ChildProcess, url = '', output = '', beforeHash = '', initialHealth: unknown
let sessionHeaders: Record<string, string> = {}, sessionCookie = ''
const observations: unknown[] = []
async function call(path: string, init: RequestInit = {}) {
  const response = await fetch(url + path, { ...init, signal: AbortSignal.timeout(5000) })
  const text = await response.text(); let body: any
  try { body = JSON.parse(text) } catch { body = text }
  return { status: response.status, headers: response.headers, body, requestId: response.headers.get('x-request-id')! }
}
async function rpc(name: string, args: unknown) {
  const response = await call('/mcp', { method: 'POST', headers: { 'x-mcp-token': mcpToken, cookie: sessionCookie, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  expect(response.status).toBe(200); expect(response.body.error).toBeUndefined(); expect(response.body.result.isError).not.toBe(true)
  return response.body.result.structuredContent ?? JSON.parse(response.body.result.content[0].text)
}
async function fileEvent(requestId: string) {
  let found: any
  await expect.poll(async () => {
    const result = await call('/api/logs?' + new URLSearchParams({ requestId, source: 'file' }), { headers: sessionHeaders })
    expect(result.status).toBe(200); found = result.body.rows.find((row: any) => row.operation === 'file.upload'); return !!found
  }, { timeout: 6000 }).toBe(true)
  const detail = await call('/api/logs/' + found.id, { headers: sessionHeaders }); expect(detail.status).toBe(200); expect(detail.body).toEqual(found)
  await expect.poll(() => output.split('\n').flatMap(line => { try { return [JSON.parse(line)] } catch { return [] } }).find(row => row.id === found.id)).toEqual(found)
  return found
}
beforeAll(async () => {
  expect(existsSync('.output/server/index.mjs')).toBe(true)
  runtime = await postgresRuntimeFixture({ dir: root })
  const pool = new pg.Pool({ connectionString: runtime.url })
  try { await registerFixtureAdmin(pool, token) } finally { await pool.end() }
  mkdirSync(files); mkdirSync(incoming)
  const port = await reserveLoopbackPort(); expect(port).not.toBe(50055); url = `http://127.0.0.1:${port}`
  child = spawnCompiledApp(port, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...runtime.env, NUXT_DB_READONLY: '0', NUXT_FILES_DIR: files, NUXT_INCOMING_DIR: incoming, NUXT_API_TOKEN: token, NUXT_MCP_TOKEN: mcpToken, NUXT_RECONCILE_PATH: join(root, 'reconcile.json') } })
  child.stdout!.on('data', c => { output += c }); child.stderr!.on('data', c => { output += c })
  const ready = await waitForHttp(url + '/api/health', { child }); initialHealth = await ready.json()
  const session = await signInFixtureAdmin(url)
  beforeHash = businessDigest(runtime)
  sessionHeaders = session.headers
  sessionCookie = session.cookie
  observations.push({ root, url, pid: child.pid, beforeHash, artifactHash: hashBuiltServer() })
}, 90000)
afterAll(async () => {
  await stopOwnedChild(child)
  const afterHash = runtime ? businessDigest(runtime) : null
  runtime?.close()
  observations.push({ afterHash, unchangedBusinessDb: afterHash === beforeHash, rawAbsent: !output.includes(payload.toString().trim()), child: { pid: child?.pid, exitCode: child?.exitCode, signalCode: child?.signalCode } })

  rmSync(root, { recursive: true, force: true })
  expect(afterHash).toBe(beforeHash); expect(output).not.toContain(payload.toString().trim())
})
async function roundTrip(disabled?: typeof fields[number]) {
  const rules = Object.fromEntries(fields.map(field => [field, field !== disabled]))
  const saved = await rpc('set_runtime_log_policy', { ...base, fieldControls: { tus: Object.fromEntries(LOG_LEVELS.map(level => [level, rules])) } })
  expect(saved.catalog.profiles).toEqual(LOG_FIELD_PROFILES); expect(saved.catalog.profiles.map((p: any) => p.key)).toEqual(['http', 'tus'])
  const read = await call('/api/logs/policy', { headers: sessionHeaders }); expect(read.body.fieldControls).toEqual(saved.fieldControls)
  expect((await rpc('get_runtime_log_policy', {})).fieldControls).toEqual(saved.fieldControls)
  // Respect the existing ten-lines/second stdout budget for the exact events compared below.
  await new Promise(resolve => setTimeout(resolve, 1050))
  const filename = `tus-${disabled?.slice(4).toLowerCase() ?? 'default'}.txt`
  const metadata = Object.entries({ source: 'jxj', kind: 'announcement', year: '2026', batch: '4', filename }).map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`).join(',')
  const created = await call('/api/uploads', { method: 'POST', headers: { ...api, 'Tus-Resumable': '1.0.0', 'Upload-Length': String(payload.length), 'Upload-Metadata': metadata } })
  expect(created.status).toBe(201); expect(created.headers.get('tus-resumable')).toBe('1.0.0')
  const id = created.headers.get('location')!.split('/').pop()!; expect(id).toMatch(/^[a-f0-9]{32}$/)
  const rejected = await call('/api/uploads/' + id, { method: 'PATCH', headers: { ...api, 'Tus-Resumable': '1.0.0', 'Upload-Offset': '2', 'content-type': 'application/offset+octet-stream' }, body: payload })
  expect(rejected.status).toBe(409)
  const completed = await call('/api/uploads/' + id, { method: 'PATCH', headers: { ...api, 'Tus-Resumable': '1.0.0', 'Upload-Offset': '0', 'content-type': 'application/offset+octet-stream' }, body: payload })
  expect(completed.status).toBe(204); expect(completed.headers.get('upload-offset')).toBe(String(payload.length))
  const path = `jxj/announcement/2026/4/${filename}`
  expect(decodeURIComponent(completed.headers.get('x-upload-path')!)).toBe(path)
  expect(readFileSync(join(files, path)).equals(payload)).toBe(true)
  expect(existsSync(join(incoming, id + '.json'))).toBe(false)
  const events = []
  for (const [response, phase, method, outcome, expectedFacts] of [
    [created, 'created', 'POST', 'started', { size: payload.length, offset: 0 }],
    // Native offset errors close the connection; the existing middleware records failure.
    [rejected, 'request-failed', 'PATCH', 'failure', {}],
    [completed, 'completed', 'PATCH', 'success', { size: payload.length, offset: payload.length }],
  ] as const) {
    const event = await fileEvent(response.requestId)
    const expectedTus: any = { uploadId: id, phase, method, ...expectedFacts }
    if (disabled) delete expectedTus[disabled.slice(4)]
    expect(event.tus).toEqual(expectedTus)
    expect(event).toMatchObject({ source: 'file', operation: 'file.upload', statusCode: response.status, outcome, durationMs: expect.any(Number), origin: { integration: 'tus', capture: 'hook' } })
    if (phase === 'request-failed') expect(event.errorCode).toBe('file_upload_failed')
    if (disabled) expect(event.fieldCapture).toEqual({ profile: 'tus', revision: saved.revision, disabled: [disabled] })
    else expect(event).not.toHaveProperty('fieldCapture')
    if (disabled === 'tus.uploadId') expect(JSON.stringify(event)).not.toContain(id)
    events.push(event)
  }
  if (disabled === 'tus.uploadId') expect(output).not.toContain(id)
  expect((await call('/api/health')).body).toEqual(initialHealth); expect(businessDigest(runtime)).toBe(beforeHash)
  observations.push({ disabled: disabled ?? 'none', uploadId: id, statuses: [created.status, rejected.status, completed.status], landed: path, fileSHA256: createHash('sha256').update(readFileSync(join(files, path))).digest('hex'), events })
}
it('real TUS defaults preserve creation failure completion context and original file placement without registration', async () => { await roundTrip() })
it('writes the first TUS PATCH bytes before the client finishes sending the body', async () => {
  const filename = 'streamed-chunk.txt'
  const metadata = Object.entries({ source: 'jxj', kind: 'announcement', year: '2026', batch: '4', filename })
    .map(([key, value]) => key + ' ' + Buffer.from(value).toString('base64')).join(',')
  const created = await call('/api/uploads', { method: 'POST', headers: {
    ...api, 'Tus-Resumable': '1.0.0', 'Upload-Length': String(payload.length), 'Upload-Metadata': metadata,
  } })
  expect(created.status).toBe(201)
  const location = new URL(created.headers.get('location')!, url)
  const staged = join(incoming, location.pathname.split('/').pop()!)
  const client = request(location, { method: 'PATCH', headers: {
    ...api, 'Tus-Resumable': '1.0.0', 'Upload-Offset': '0', 'Content-Length': String(payload.length),
    'content-type': 'application/offset+octet-stream',
  } })
  const completed = new Promise<number>((resolve, reject) => {
    client.once('error', reject)
    client.once('response', response => {
      response.resume()
      resolve(response.statusCode!)
    })
  })
  void completed.catch(() => {})
  try {
    client.write(payload.subarray(0, 4))
    await expect.poll(() => statSync(staged, { throwIfNoEntry: false })?.size ?? 0).toBe(4)
    client.end(payload.subarray(4))
    expect(await completed).toBe(204)
    expect(readFileSync(join(files, 'jxj/announcement/2026/4', filename))).toEqual(payload)
  } finally {
    client.destroy()
  }
})
for (const field of fields) it(`real TUS ${field} off preserves phase response bytes and registration separation`, async () => { await roundTrip(field) })
it('real TUS pre-create rejection has no invented context or capture despite disabled TUS fields', async () => {
  await rpc('set_runtime_log_policy', { ...base, fieldControls: { tus: Object.fromEntries(LOG_LEVELS.map(level => [level, Object.fromEntries(fields.map(field => [field, false]))])) } })
  await new Promise(resolve => setTimeout(resolve, 1050))
  // Missing protocol version is rejected before onIncomingRequest assigns an id.
  // Metadata rejection happens later and legitimately already has a library id.
  const rejected = await call('/api/uploads', { method: 'POST', headers: { ...api, 'Upload-Length': '12' } })
  expect(rejected.status).toBe(412)
  const event = await fileEvent(rejected.requestId)
  expect(event).toMatchObject({ source: 'file', outcome: 'denied', errorCode: 'file_upload_rejected' }); expect(event).not.toHaveProperty('tus'); expect(event).not.toHaveProperty('fieldCapture')
})
it('real TUS policy keeps HTTP profile MCP transport and legacy PATCH independently effective', async () => {
  const before = await call('/api/logs/policy', { headers: sessionHeaders })
  const legacy = await call('/api/logs/policy', { method: 'PATCH', headers: sessionHeaders, body: JSON.stringify(base) })
  expect(legacy.status).toBe(200); expect(legacy.body.fieldControls).toEqual(before.body.fieldControls)
  const health = await call('/api/health')
  expect(health.status).toBe(200)
  expect(health.body).toEqual(initialHealth)
  expect((await call('/api/jobs/kinds')).status).toBe(401)
  const kinds = await call('/api/jobs/kinds', { headers: api })
  expect(kinds.status).toBe(200)
  let http: any
  await expect.poll(async () => {
    const listed = await call('/api/logs?' + new URLSearchParams({ requestId: kinds.requestId }), { headers: sessionHeaders })
    http = listed.body.rows.find((event: any) => event.source === 'http')
    return !!http
  }).toBe(true)
  expect(http).toMatchObject({ httpMethod: 'GET', httpRoute: '/api/jobs/kinds', statusCode: 200, durationMs: expect.any(Number) })
  expect(http).not.toHaveProperty('fieldCapture')
  const transport = await call('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) })
  expect(transport.status).toBe(200)
  let mcp: any
  await expect.poll(async () => { const listed = await call('/api/logs?' + new URLSearchParams({ requestId: transport.requestId }), { headers: sessionHeaders }); mcp = listed.body.rows.find((e: any) => e.source === 'mcp'); return !!mcp }).toBe(true)
  expect(mcp).toMatchObject({ httpMethod: 'POST', httpRoute: '/mcp', statusCode: 200, durationMs: expect.any(Number) }); expect(mcp).not.toHaveProperty('fieldCapture')
  expect((await call('/api/logs/policy')).status).toBe(401)
})
