import { listAllMcpTools } from '../../support/mcp-tools'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import pg from 'pg'
import { registerFixtureAdmin, registerFixtureApiKey, signInFixtureAdmin } from '../../support/admin-auth'
import { spawnCompiledApp, reserveLoopbackPort, stopOwnedChild, waitForHttp } from '../../support/owned-process.mjs'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { storedLogRows } from '../fixtures/runtime'
import { businessDigest } from '../fixtures/business-state'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

/**
 * #180 actual built Nuxt seam: a fresh synthetic business DB and an independent
 * PostgreSQL log schema. Only public HTTP is asserted; the parent service/fixture is
 * never touched.
 */
const root = mkdtempSync(join(tmpdir(), 'log-usability-180-http-'))
const token = 'synthetic-log180-api', logsReadToken = 'nblogs_synthetic_log180_read', mcpReadToken = 'nbmcp_synthetic_log180_read'
const PRIVATE = 'PRIVATE180_HTTP_NONCE'
let runtime: Awaited<ReturnType<typeof postgresRuntimeFixture>>
let child: ReturnType<typeof spawnCompiledApp>, baseUrl = '', output = ''
let sessionHeaders: Record<string, string> = {}, sessionCookie = ''

const mcpReadHeaders = { 'x-api-key': mcpReadToken }
const apiHeaders = { authorization: `Bearer ${token}` }
const apiKeyHeader = { 'x-api-key': token }
const logsReadHeaders = { authorization: `Bearer ${logsReadToken}` }
const logsReadApiKeyHeader = { 'x-api-key': logsReadToken }
const url = (path: string) => baseUrl + path
async function json(response: Response) { return response.json() as Promise<any> }
async function call(path: string, init: RequestInit = {}) {
  const response = await fetch(url(path), init)
  const text = await response.text()
  let body: any
  try { body = JSON.parse(text) } catch { body = text }
  return { status: response.status, body, headers: response.headers, requestId: response.headers.get('x-request-id')! }
}
async function logs(filter: string) {
  const response = await call('/api/logs?' + new URLSearchParams({ limit: '100', ...Object.fromEntries(new URLSearchParams(filter)) }), { headers: logsReadHeaders })
  expect(response.status).toBe(200)
  return response.body.rows as any[]
}
async function waitLog(requestId: string) {
  for (let i = 0; i < 80; i++) {
    const rows = await logs('requestId=' + requestId)
    if (rows.length) return rows
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('request log did not persist')
}
async function detail(id: string) {
  const response = await call('/api/logs/' + id, { headers: logsReadHeaders })
  expect(response.status).toBe(200)
  return response.body
}
async function mcp(method: string, params: unknown, headers: Record<string, string>) {
  return call('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
}

beforeAll(async () => {
  runtime = await postgresRuntimeFixture({ dir: root })
  const pool = new pg.Pool({ connectionString: runtime.url })
  try {
    await registerFixtureAdmin(pool, token)
    await registerFixtureApiKey(pool, { id: 'fixture-mcp-read-k1', name: 'fixture-mcp-read', token: mcpReadToken, preset: 'mcp_readonly' })
    await registerFixtureApiKey(pool, { id: 'fixture-log-read-k1', name: 'fixture-ops-logs-read', token: logsReadToken, preset: 'ops_logs_read' })
  } finally {
    await pool.end()
  }
  const port = await reserveLoopbackPort()
  baseUrl = `http://127.0.0.1:${port}`
  child = spawnCompiledApp(port, {
    cwd: resolve(import.meta.dirname, '../../..'),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...runtime.env,
      NUXT_DB_READONLY: '0',
      NUXT_FILES_DIR: join(root, 'files'), NUXT_INCOMING_DIR: join(root, 'incoming'),
      NUXT_API_TOKEN: token,
    },
  })
  child.stdout!.on('data', chunk => { output += chunk.toString() })
  child.stderr!.on('data', chunk => { output += chunk.toString() })
  mkdirSync(join(root, 'files'), { recursive: true })
  mkdirSync(join(root, 'incoming'), { recursive: true })
  await waitForHttp(url('/api/health'), { child, timeoutMs: 120_000 })
  const session = await signInFixtureAdmin(baseUrl)
  sessionHeaders = session.headers
  sessionCookie = session.cookie
}, 360_000)

afterAll(async () => {
  if (child) await stopOwnedChild(child)
  runtime?.close()
  writeFileSync(join(root, 'server.log'), output)
  rmSync(root, { recursive: true, force: true })
})

it('records a real matched HTTP template and method in the protected list and detail', async () => {
  const health = await call(`/api/file-library?probe=${PRIVATE}`, { headers: { ...apiHeaders, cookie: PRIVATE } })
  expect(health.status).toBe(200)
  const rows = await waitLog(health.requestId)
  expect(rows).toHaveLength(1)
  const summary = rows[0]
  expect(summary).toMatchObject({
    source: 'http', module: 'core', operation: 'http.request', outcome: 'success', statusCode: 200,
    origin: {runtime:'node',integration:'nuxt-nitro',capture:'framework',execution:'request'},
    httpMethod: 'GET', httpRoute: '/api/file-library',
    actor: { type: 'admin', id: 'fixture-admin-u1', via: 'api_key' },
  })
  const event = await detail(summary.id)
  expect(event).toMatchObject({ id: summary.id, module: 'core', httpMethod: 'GET', httpRoute: '/api/file-library', statusCode: 200, actor: { type: 'admin', id: 'fixture-admin-u1', via: 'api_key' } })
  expect(await logs(`requestId=${health.requestId}&module=core&source=http&level=info&outcome=success`))
    .toMatchObject([{ id: summary.id, module: 'core' }])
  expect(await logs(`requestId=${health.requestId}&module=sme-roster`)).toEqual([])
  expect((await call('/api/logs?module=unknown-module', { headers: logsReadHeaders })).status).toBe(400)
  expect((await call('/api/logs?limit=5', { headers: apiHeaders })).status).toBe(403)
  expect(JSON.stringify({ summary, event })).not.toContain(PRIVATE)
  expect(output).not.toContain(PRIVATE)

  const listed = await call('/api/logs?limit=5', { headers: logsReadHeaders })
  expect(listed.status).toBe(200)
  const denied = await call('/api/logs?limit=5')
  expect(denied.status).toBe(401)
  expect(listed.requestId).toBeTruthy()
  expect(denied.requestId).toBeTruthy()
  const subsequent = await call('/api/file-library', { headers: apiHeaders })
  expect(subsequent.status).toBe(200)
  await waitLog(subsequent.requestId)
  expect(await logs(`requestId=${listed.requestId}`)).toEqual([])
  expect(await logs(`requestId=${denied.requestId}`)).toEqual([])
  const deniedDetail = await call('/api/logs/' + summary.id, {})
  expect(deniedDetail.status).toBe(401)
})

it('uses a dynamic route template without persisting the concrete id or query value', async () => {
  const response = await call(`/api/files/987654321?name=${PRIVATE}`, { headers: { ...apiHeaders, 'x-request-id': PRIVATE, cookie: PRIVATE } })
  expect([400, 404, 415, 500]).toContain(response.status)
  const rows = await waitLog(response.requestId)
  expect(rows).toHaveLength(1)
  const summary = rows[0]
  expect(summary).toMatchObject({ source: 'http', module: 'core', httpMethod: 'GET', httpRoute: '/api/files/:id' })
  const serialized = JSON.stringify({ summary, detail: await detail(summary.id) })
  expect(serialized).not.toContain('987654321')
  expect(serialized).not.toContain(PRIVATE)
  expect(storedLogRows(runtime)).not.toContain('987654321')
  expect(storedLogRows(runtime)).not.toContain(PRIVATE)
})

for (const action of ['commit', 'preflight'] as const) it(`retains the parse-result ${action} template on authenticated invalid-id POST without business writes`, async () => {
  // Invalid IDs are rejected before opening the business DB or reading a file.
  const fileId = 'issue375-invalid-file-853629741'
  const path = `/api/files/${fileId}/parse-result/${action}`
  const requestURL = new URL(path, baseUrl).href
  const template = `/api/files/:id/parse-result/${action}`
  const dbHash = () => businessDigest(runtime)
  const before = dbHash()
  const response = await call(path, { method: 'POST', headers: { ...apiHeaders, 'content-type': 'application/json' }, body: '{}' })
  expect(response.status).toBe(400)
  // Nitro echoes the submitted URL here; ID privacy covers protected log responses below.
  expect(response.body.url).toBe(requestURL)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.body.message).toBe('文件 ID 非法')
  expect(response.requestId).toBeTruthy()
  const rows = await waitLog(response.requestId)
  const event = rows.find(row => row.operation === 'http.request')
  expect(event).toMatchObject({ source: 'http', httpMethod: 'POST', httpRoute: template, statusCode: 400 })
  const stored = await detail(event.id)
  expect(stored).toEqual(event)
  expect(JSON.stringify({ rows, stored })).not.toContain(fileId)
  expect(output).not.toContain(fileId)
  expect(storedLogRows(runtime)).not.toContain(fileId)
  expect(dbHash()).toBe(before)
})

it('records the MCP transport template and exposes the same facts through MCP', async () => {
  const listed = await mcp('tools/list', {}, mcpReadHeaders)
  expect(listed.status).toBe(200)
  const rows = await waitLog(listed.requestId)
  expect(rows[0]).toMatchObject({ source: 'mcp', module: 'core', operation: 'mcp.request', httpMethod: 'POST', httpRoute: '/mcp', origin: {runtime:'node',integration:'mcp-toolkit',capture:'framework',execution:'request'} })

  const rpc = await mcp('tools/call', { name: 'list_runtime_logs', arguments: { requestId: rows[0].requestId, module: 'core', source: 'mcp' } }, logsReadApiKeyHeader)
  expect(rpc.status).toBe(200)
  const payload = rpc.body.result.structuredContent ?? JSON.parse(rpc.body.result.content[0].text)
  expect(payload.rows).toMatchObject([{ module: 'core', httpMethod: 'POST', httpRoute: '/mcp' }])
  const excluded = await mcp('tools/call', { name: 'list_runtime_logs', arguments: { requestId: rows[0].requestId, module: 'sme-roster' } }, logsReadApiKeyHeader)
  expect(excluded.status).toBe(200)
  expect((excluded.body.result.structuredContent ?? JSON.parse(excluded.body.result.content[0].text)).rows).toEqual([])
  const forbiddenMcp = await mcp('tools/call', { name: 'list_runtime_logs', arguments: { requestId: rows[0].requestId } }, apiKeyHeader)
  expect(forbiddenMcp.status).toBe(403)
  expect(forbiddenMcp.body.error.code).toBe('forbidden')
})

it('records one successful tool call after a progress stream completes', async () => {
  const response = await mcp('tools/call', {
    _meta: { progressToken: 'log-fixture' }, name: 'get_platform_capabilities', arguments: {},
  }, mcpReadHeaders)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  expect(response.body).toContain('credentialInput')
  const rows = await waitLog(response.requestId)
  expect(rows.filter(row => row.operation === 'mcp.tool.get_platform_capabilities').map(row => row.outcome))
    .toEqual(['success'])
})

it('captures real MCP SDK initialize clientInfo once and keeps stateless tool calls unattributed', async () => {
  const client = new Client({ name: 'cursor-vscode', version: '0.49.1' }, { capabilities: {} })
  const transport = new StreamableHTTPClientTransport(new URL(url('/mcp')), {
    requestInit: { headers: { ...mcpReadHeaders, accept: 'application/json, text/event-stream' } },
  })
  try {
    await client.connect(transport)
    const tools = await listAllMcpTools(params => client.listTools(params))
    expect(tools.tools.some(tool => tool.name === 'get_platform_capabilities')).toBe(true)
    const result = await client.callTool({ name: 'get_platform_capabilities', arguments: {} })
    expect(result.isError).not.toBe(true)

    let rows: any[] = []
    for (let i = 0; i < 80; i++) {
      rows = await logs('source=mcp&limit=100')
      if (rows.some(row => row.mcp?.client?.name === 'cursor') && rows.some(row => row.operation === 'mcp.tool.get_platform_capabilities')) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    const initialized = rows.find(row => row.operation === 'mcp.request' && row.mcp?.rpcMethod === 'initialize')
    expect(initialized).toMatchObject({
      source: 'mcp', operation: 'mcp.request', mcp: {
        transport: 'streamable-http', sessionMode: 'stateless', rpcMethod: 'initialize',
        client: { name: 'cursor', version: '0.49.1', trust: 'self-reported', capturedAt: 'initialize' },
        protocolVersionRequested: expect.stringMatching(/^202[45]-/),
      },
    })
    expect(JSON.stringify(rows)).not.toContain('cursor-vscode')
    expect(JSON.stringify(rows)).not.toContain('mcp-session-id')
    const toolEvent = rows.find(row => row.operation === 'mcp.tool.get_platform_capabilities')!
    expect(toolEvent).toMatchObject({
      source: 'mcp', module: 'sme-roster', mcp: { transport: 'streamable-http', sessionMode: 'stateless', rpcMethod: 'tools/call', tool: 'get_platform_capabilities' },
    })
    expect(toolEvent.mcp?.client).toBeUndefined()
    const detailEvent = await detail(toolEvent.id)
    expect(detailEvent.mcp).toMatchObject({ rpcMethod: 'tools/call', tool: 'get_platform_capabilities' })
    expect(detailEvent.mcp?.client).toBeUndefined()
  } finally {
    await transport.close().catch(() => {})
    await client.close().catch(() => {})
  }
})

it('records a real tus create and final PATCH with the server upload id and per-request phase', async () => {
  const data = 'hello'
  const metadata = [
    `source ${Buffer.from('jxj').toString('base64')}`,
    `kind ${Buffer.from('announcement').toString('base64')}`,
    `year ${Buffer.from('2026').toString('base64')}`,
    `batch ${Buffer.from('1').toString('base64')}`,
    `filename ${Buffer.from('tus-log-180.txt').toString('base64')}`,
  ].join(',')
  const tus = { 'Tus-Resumable': '1.0.0' }
  const created = await call('/api/uploads', {
    method: 'POST',
    headers: { ...apiHeaders, ...tus, 'Upload-Length': String(data.length), 'Upload-Metadata': metadata },
  })
  expect(created.status).toBe(201)
  const id = (created.headers.get('location') ?? '').split('/').filter(Boolean).pop()!
  expect(id).toMatch(/^[a-f0-9]{32}$/)
  const createdRows = await waitLog(created.requestId)
  expect(createdRows.find(row => row.operation === 'file.upload')).toMatchObject({
    source: 'file', module: 'core', outcome: 'started', statusCode: 201,
    tus: { uploadId: id, phase: 'created', method: 'POST', size: data.length, offset: 0 },
  })

  const finished = await call(`/api/uploads/${id}`, {
    method: 'PATCH',
    headers: { ...apiHeaders, ...tus, 'Upload-Offset': '0', 'Content-Type': 'application/offset+octet-stream' },
    body: data,
  })
  expect(finished.status).toBe(204)
  expect(decodeURIComponent(finished.headers.get('x-upload-path') ?? '')).toBe('jxj/announcement/2026/1/tus-log-180.txt')
  const finishedRows = await waitLog(finished.requestId)
  expect(finishedRows.find(row => row.operation === 'file.upload')).toMatchObject({
    source: 'file', module: 'core', outcome: 'success', statusCode: 204,
    origin: {runtime:'node',integration:'tus',capture:'hook',execution:'request'},
    durationMs: expect.any(Number),
    tus: { uploadId: id, phase: 'completed', method: 'PATCH', size: data.length, offset: data.length },
  })
  expect(JSON.stringify({ createdRows, finishedRows })).not.toContain('tus-log-180.txt')
})

it('logs the registered catch-all without exposing the unmatched request path', async () => {
  const response = await call(`/api/does-not-exist/${PRIVATE}`)
  expect(response.status).toBe(404)
  const rows = await waitLog(response.requestId)
  expect(rows[0]).toMatchObject({
    source: 'http', module: null, httpMethod: 'GET', statusCode: 404, httpRoute: '/api/**:unmatched',
  })
  expect(JSON.stringify(rows[0])).not.toContain(PRIVATE)
})

it('drops a non-vocabulary method instead of persisting it', async () => {
  const response = await call('/api/health', { method: 'PROPFIND' })
  expect([200, 404, 405, 501]).toContain(response.status)
  const rows = await waitLog(response.requestId)
  expect(rows[0]).not.toHaveProperty('httpMethod')
  expect(JSON.stringify(rows[0])).not.toContain('PROPFIND')
})

it('carries the MCP template into request-scoped semantic tool events', async () => {
  const response = await mcp('tools/call', { name: 'get_platform_capabilities', arguments: {} }, mcpReadHeaders)
  expect(response.status).toBe(200)
  for (let i = 0; i < 80; i++) {
    const rows = await logs('requestId=' + response.requestId)
    const semantic = rows.find(row => row.operation === 'mcp.tool.get_platform_capabilities')
    if (semantic) {
      expect(semantic).toMatchObject({ source: 'mcp', module: 'sme-roster', httpMethod: 'POST', httpRoute: '/mcp' })
      expect(rows.find(row => row.operation === 'mcp.request')).toMatchObject({ module: 'sme-roster' })
      return
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('semantic MCP event did not persist')
})

it('records the matched HTTP template on a semantic operation', async () => {
  const response = await call('/api/roster/enterprises/999999/aliases', { headers: apiHeaders })
  expect([200, 404]).toContain(response.status)
  for (let i = 0; i < 80; i++) {
    const rows = await logs('requestId=' + response.requestId)
    const semantic = rows.find(row => row.operation === 'maintenance.alias.list')
    if (semantic) {
      expect(semantic).toMatchObject({ source: 'http', module: 'sme-roster', httpMethod: 'GET', httpRoute: '/api/roster/enterprises/:id/aliases' })
      return
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('semantic HTTP event did not persist')
})


it('records the requested file id on a real delete failure', async () => {
  const response = await call('/api/files/987654321', { method: 'DELETE', headers: { ...apiHeaders, 'content-type': 'application/json' }, body: '{}' })
  expect([400, 404, 409]).toContain(response.status)
  const rows = await waitLog(response.requestId)
  expect(rows.find(row => row.operation === 'file.maintenance.remove')).toMatchObject({
    source: 'file', module: 'core', outcome: 'denied', errorCode: 'file_remove_failed', fileId: 987654321,
  })
})

it('does not fabricate a file target for an invalid delete id', async () => {
  const response = await call('/api/files/alice', { method: 'DELETE', headers: { ...apiHeaders, 'content-type': 'application/json' }, body: '{}' })
  expect(response.status).toBe(400)
  const rows = await waitLog(response.requestId)
  expect(rows.some(row => row.source === 'file')).toBe(false)
})


it('saves dual collection rules through protected REST and MCP while disabled business requests still return 200', async () => {
  const patch = (body:unknown, authorized=true) => call('/api/logs/policy',{method:'PATCH',headers:authorized?sessionHeaders:{'content-type':'application/json'},body:JSON.stringify(body)})
  const initial = await call('/api/logs/policy',{headers:logsReadHeaders})
  expect(initial.status).toBe(200)
  expect(Object.keys(initial.body.collection.sources)).toHaveLength(13)
  expect(Object.keys(initial.body.collection.integrations)).toHaveLength(11)
  expect(initial.body.catalog.integrations.find((x:any)=>x.key==='drizzle')).toMatchObject({state:'supported',configurable:true,category:'technical',runtimes:['node']})
  const base = {retentionDays:initial.body.retentionDays,maxBytes:initial.body.maxBytes}
  expect((await patch({...base,collection:{sources:{http:{enabled:false,minLevel:'debug'}}}},false)).status).toBe(401)
  expect((await call('/api/logs/policy',{method:'PATCH',headers:{...logsReadHeaders,'content-type':'application/json'},body:JSON.stringify(base)})).status).toBe(403)
  const disabled=await patch({...base,collection:{sources:{http:{enabled:false,minLevel:'debug'}}}})
  expect(disabled.status).toBe(200)
  expect(disabled.body.revision).toBe(initial.body.revision+1)
  const health=await call('/api/file-library',{headers:apiHeaders})
  expect(health.status).toBe(200)
  await new Promise(r=>setTimeout(r,250))
  expect(await logs('requestId='+health.requestId)).toEqual([])
  expect(output).not.toContain(health.requestId)
  expect((await patch({...base})).status).toBe(200)
  expect((await call('/api/logs/policy',{headers:logsReadHeaders})).body.collection.sources.http.enabled).toBe(false)
  for(const invalid of [{...base,revision:1},{...base,catalog:{}},{...base,collection:{sources:{http:{enabled:true}}}},{...base,collection:{integrations:{unknown_library:{enabled:true,minLevel:'debug'}}}}]) {
    expect((await patch(invalid)).status).toBe(400)
    const rpc=await mcp('tools/call',{name:'set_runtime_log_policy',arguments:invalid},sessionHeaders)
    expect(rpc.status).toBe(200)
    expect(rpc.body.error.data.code).toBe('invalid_log_input')
  }
  const denied=await mcp('tools/call',{name:'set_runtime_log_policy',arguments:base},{})
  expect(denied.status).toBe(401)
  expect(denied.requestId).toBeTruthy()
  const keyWriteDenied=await mcp('tools/call',{name:'set_runtime_log_policy',arguments:base},logsReadApiKeyHeader)
  expect(keyWriteDenied.status).toBe(403)
  expect(keyWriteDenied.body.error.data.code).toBe('forbidden')
  const restored=await mcp('tools/call',{name:'set_runtime_log_policy',arguments:{...base,collection:{sources:{http:{enabled:true,minLevel:'debug'}}}}},sessionHeaders)
  expect(restored.status).toBe(200)
  expect(restored.body.result.isError).not.toBe(true)
  const read=await mcp('tools/call',{name:'get_runtime_log_policy',arguments:{}},logsReadApiKeyHeader)
  const policy=read.body.result.structuredContent??JSON.parse(read.body.result.content[0].text)
  expect(policy.collection.sources.http).toEqual({enabled:true,minLevel:'debug'})
  const policyAudit = await waitOperation(restored.requestId, 'logging.policy')
  expect(policyAudit[0]).toMatchObject({ source: 'log', operation: 'logging.policy', outcome: 'success', actor: { type: 'admin', id: 'fixture-admin-u1', via: 'session' } })
  const after=await call('/api/file-library',{headers:apiHeaders})
  expect(after.status).toBe(200)
  expect((await waitLog(after.requestId))[0]).toMatchObject({source:'http',outcome:'success'})
  expect((await call('/api/logs/policy',{headers:logsReadHeaders})).body.status.filtered).toBeGreaterThan(0)
})

async function policyPatch(collection: unknown) {
  const current = await call('/api/logs/policy', { headers: logsReadHeaders })
  const response = await call('/api/logs/policy', { method: 'PATCH', headers: sessionHeaders,
    body: JSON.stringify({ retentionDays: current.body.retentionDays, maxBytes: current.body.maxBytes, collection }) })
  expect(response.status).toBe(200)
  return response.body
}
async function waitOperation(requestId: string, operation: string) {
  for (let i = 0; i < 80; i++) {
    const rows = await logs(new URLSearchParams({ requestId, operation }).toString())
    if (rows.length) return rows
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('expected fixed operation did not persist: ' + operation)
}

async function waitFiltered(minimum: number) {
  // Intake transport endpoints intentionally have no http.request event.
  // The writer's filtered counter is the observable negative-path witness.
  for (let i = 0; i < 80; i++) {
    const policy = await call('/api/logs/policy', { headers: logsReadHeaders })
    if (policy.body.status.filtered >= minimum) return
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('filtered batch did not finish')
}

it.each([
  ['roster', 'sme-roster', 'client.roster.script_error'],
  ['roster-workspace', 'sme-roster', 'client.other.script_error'],
  ['preview', 'core', 'client.other.script_error'],
  ['ocr', 'core', 'client.other.script_error'],
])('stores the registered module for the %s browser page through Nitro intake', async (page, module, operation) => {
  const accepted = await call('/api/logs/client', {
    method: 'POST',
    headers: sessionHeaders,
    body: JSON.stringify([{ event: { kind: 'script_error', page, level: 'error', url: PRIVATE, module: 'forged' } }]),
  })
  expect(accepted.status).toBe(202)
  expect(accepted.body.accepted).toBe(1)
  const [row] = await waitOperation(accepted.requestId, operation)
  expect(row).toMatchObject({ source: 'client', module, level: 'error', outcome: 'failure', requestId: accepted.requestId, actor: { type: 'admin', id: 'fixture-admin-u1', via: 'session' } })
  expect(JSON.stringify(await detail(row.id))).not.toContain(PRIVATE)
})

it('accepts same-origin pre-login diagnostic batches anonymously and rejects mixed batches and API keys', async () => {
  const sameOrigin = { origin: baseUrl, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
  const accepted = await call('/api/logs/client', {
    method: 'POST',
    headers: sameOrigin,
    body: JSON.stringify([
      { event: { kind: 'vue_error', page: 'login', level: 'error' } },
      { event: { kind: 'interaction_failure', page: 'login', level: 'warn' } },
    ]),
  })
  expect(accepted.status).toBe(202)
  expect(accepted.body.accepted).toBe(2)
  const [row] = await waitOperation(accepted.requestId, 'client.login.vue_error')
  expect(row).toMatchObject({ source: 'client', module: 'core', actor: { type: 'anonymous' } })

  const mixed = await call('/api/logs/client', {
    method: 'POST',
    headers: sameOrigin,
    body: JSON.stringify([
      { event: { kind: 'vue_error', page: 'login', level: 'error' } },
      { event: { kind: 'vue_error', page: 'logs', level: 'error' } },
    ]),
  })
  expect(mixed.status).toBe(401)
  expect(await logs('requestId=' + mixed.requestId)).toEqual([])

  const crossOrigin = await call('/api/logs/client', {
    method: 'POST',
    headers: { origin: 'https://evil.invalid', 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' },
    body: JSON.stringify([{ event: { kind: 'vue_error', page: 'login', level: 'error' } }]),
  })
  expect(crossOrigin.status).toBe(401)

  const keyClient = await call('/api/logs/client', {
    method: 'POST',
    headers: { ...logsReadHeaders, 'content-type': 'application/json' },
    body: JSON.stringify([{ event: { kind: 'vue_error', page: 'login', level: 'error' } }]),
  })
  expect(keyClient.status).toBe(403)
})

it('persists the four real client integration mappings and applies their protected runtime rules', async () => {
  const previous = (await call('/api/logs/policy', { headers: logsReadHeaders })).body.collection
  const keys = ['tus-client', 'embedpdf', 'pinia-colada', 'vue-router']
  const rules = (enabled: boolean, minLevel = 'debug') => Object.fromEntries(keys.map(key => [key, { enabled, minLevel }]))
  const samples = [
    ['tus_upload_success', 'tus-client', 'client.tus.upload_success'],
    ['pdf_document_ready', 'embedpdf', 'client.embedpdf.document_ready'],
    ['colada_query_success', 'pinia-colada', 'client.colada.query_success'],
    ['router_navigation_success', 'vue-router', 'client.router.navigation_success'],
  ]
  const send = (page: string, signals = samples.map(item => item[0]!)) => call('/api/logs/client', {
    method: 'POST', headers: sessionHeaders,
    body: JSON.stringify(signals.map(signal => ({ event: { kind: 'library_signal', signal, page,
      origin: { runtime: 'node', integration: 'drizzle' }, operation: PRIVATE, params: [PRIVATE], url: PRIVATE, level: 'fatal', outcome: 'denied',
    } }))),
  })
  try {
    await policyPatch({ sources: { client: { enabled: true, minLevel: 'debug' } }, integrations: rules(true) })
    const accepted = await send('files')
    expect(accepted.status).toBe(202)
    expect(accepted.body.accepted).toBe(4)
    for (const [, integration, operation] of samples) {
      const [row] = await waitOperation(accepted.requestId, operation!)
      expect(row).toMatchObject({ source: 'client', module: 'core', outcome: 'success', level: 'info',
        origin: { runtime: 'browser', integration, capture: 'hook', execution: 'page' } })
      expect(JSON.stringify(await detail(row.id))).not.toContain(PRIVATE)
    }
    await policyPatch({ integrations: rules(false) })
    const beforeDisabled = (await call('/api/logs/policy', { headers: logsReadHeaders })).body.status.filtered
    const disabled = await send('tasks')
    expect(disabled.status).toBe(202)
    await waitFiltered(beforeDisabled + 4)
    expect((await logs('requestId=' + disabled.requestId)).filter(row => row.source === 'client')).toEqual([])
    await policyPatch({ sources: { client: { enabled: false, minLevel: 'debug' } }, integrations: rules(true) })
    const beforeSource = (await call('/api/logs/policy', { headers: logsReadHeaders })).body.status.filtered
    const sourceDisabled = await send('roster')
    expect(sourceDisabled.status).toBe(202)
    await waitFiltered(beforeSource + 4)
    expect((await logs('requestId=' + sourceDisabled.requestId)).filter(row => row.source === 'client')).toEqual([])
    await policyPatch({ sources: { client: { enabled: true, minLevel: 'info' } }, integrations: rules(true, 'warn') })
    const threshold = await send('other', ['pdf_document_ready', 'pdf_log_warn'])
    expect(threshold.status).toBe(202)
    const warning = await waitOperation(threshold.requestId, 'client.embedpdf.log_warn')
    expect(warning[0]).toMatchObject({ module: null, level: 'warn', outcome: 'unknown', origin: { integration: 'embedpdf' } })
    expect((await logs('requestId=' + threshold.requestId)).filter(row => row.source === 'client')).toHaveLength(1)
    await policyPatch({ sources: { client: { enabled: true, minLevel: 'debug' } }, integrations: rules(true) })
    const restored = await send('settings')
    expect(restored.status).toBe(202)
    for (const [, , operation] of samples) expect(await waitOperation(restored.requestId, operation!)).toHaveLength(1)
    expect(output).not.toContain(PRIVATE)
    expect(storedLogRows(runtime)).not.toContain(PRIVATE)
  } finally { await policyPatch(previous) }
})

it('keeps real worker queries successful while Drizzle and system rules independently suppress attempts', async () => {
  const previous = (await call('/api/logs/policy', { headers: logsReadHeaders })).body.collection
  const read = async () => {
    const response = await call('/api/roster/current-enterprises?titleCode=specialized_sme&q=' + PRIVATE, { headers: apiHeaders })
    expect(response.status).toBe(200)
    // The terminal witness is emitted by the same child after its query hooks.
    const events = await waitOperation(response.requestId, 'enterprise_read.execute')
    expect(events.every(row => row.module === 'sme-roster')).toBe(true)
    return response
  }
  try {
    await policyPatch({ sources: { system: { enabled: true, minLevel: 'debug' } }, integrations: { drizzle: { enabled: true, minLevel: 'debug' } } })
    const enabled = await read()
    const attempts = (await logs('requestId=' + enabled.requestId)).filter(row => row.origin?.integration === 'drizzle')
    expect(attempts.length).toBeGreaterThan(0)
    for (const row of attempts) {
      expect(row).toMatchObject({ source: 'system', level: 'debug', outcome: 'started', resourceType: 'database_connection', resourceId: 'enterprise_read',
        origin: { runtime: 'node', integration: 'drizzle', capture: 'hook', execution: 'worker' } })
      expect(Number.isSafeInteger(row.counts.total)).toBe(true)
      expect(row.counts.total).toBeGreaterThan(0)
      expect((await detail(row.id)).counts).toEqual(row.counts)
    }
    const status = (await call('/api/logs/policy', { headers: logsReadHeaders })).body.status
    expect(status).toMatchObject({ dropped: 0, writeUnknown: 0 })
    expect(Number.isSafeInteger(status.coalesced)).toBe(true)
    await policyPatch({ integrations: { drizzle: { enabled: false, minLevel: 'debug' } } })
    const disabled = await read()
    expect((await logs('requestId=' + disabled.requestId)).filter(row => row.origin?.integration === 'drizzle')).toEqual([])
    await policyPatch({ sources: { system: { enabled: false, minLevel: 'debug' } }, integrations: { drizzle: { enabled: true, minLevel: 'debug' } } })
    const sourceDisabled = await read()
    expect((await logs('requestId=' + sourceDisabled.requestId)).filter(row => row.origin?.integration === 'drizzle')).toEqual([])
    expect(output).not.toContain(PRIVATE)
  } finally { await policyPatch(previous) }
// Three real isolated worker executions plus durable log/policy acknowledgements.
}, 15_000)

it('reads key issuance and revocation audits through REST and MCP without storing the issued key', async () => {
  const issued = await call('/api/settings/api-keys', {
    method: 'POST', headers: sessionHeaders,
    body: JSON.stringify({ name: PRIVATE, preset: 'ops_logs_read' }),
  })
  expect(issued.status).toBe(201)
  const key = issued.body.key
  expect(key).toEqual(expect.any(String))
  const [audit] = await waitOperation(issued.requestId, 'auth.api_key.create')
  expect(audit).toMatchObject({
    source: 'auth', outcome: 'success', actor: { type: 'admin', id: 'fixture-admin-u1', via: 'session' },
  })
  const read = await mcp('tools/call', { name: 'get_runtime_log', arguments: { id: audit.id } },
    { 'x-api-key': key })
  expect(read.status).toBe(200)
  expect(read.body.result.structuredContent ?? JSON.parse(read.body.result.content[0].text)).toEqual(await detail(audit.id))
  const pool = new pg.Pool({ connectionString: runtime.url })
  try {
    const usage = await pool.query('SELECT request_count FROM business.auth_api_key WHERE id = $1', [issued.body.id])
    expect(usage.rows[0].request_count).toBe(1)
  } finally {
    await pool.end()
  }
  const revoked = await call('/api/settings/api-keys/' + issued.body.id, { method: 'DELETE', headers: sessionHeaders })
  expect(revoked.status).toBe(200)
  const [revocation] = await waitOperation(revoked.requestId, 'auth.api_key.revoke')
  expect(revocation).toMatchObject({ source: 'auth', actor: audit.actor, outcome: 'success' })
  expect((await call('/api/logs', { headers: { 'x-api-key': key } })).status).toBe(401)
  expect(await logs('source=auth&operation=auth.sign_in')).toEqual(expect.arrayContaining([
    expect.objectContaining({ actor: audit.actor, outcome: 'success' }),
  ]))
  const update = await call('/api/settings/credentials', {
    method: 'PATCH', headers: sessionHeaders, body: JSON.stringify({ 'core.ocrToken': PRIVATE }),
  })
  expect(update.status).toBe(200)
  const reveal = await call('/api/settings/credentials/core.ocrToken/reveal', {
    method: 'POST', headers: sessionHeaders, body: '{}',
  })
  expect(reveal.body).toEqual({ value: PRIVATE })
  for (const [id, operation] of [[update.requestId, 'auth.credentials.update'], [reveal.requestId, 'auth.credentials.reveal']] as const) {
    const [event] = await waitOperation(id, operation)
    expect(event).toMatchObject({ source: 'auth', actor: audit.actor, outcome: 'success' })
  }
  const raw = storedLogRows(runtime)
  for (const secret of [key, PRIVATE, sessionCookie, 'fixture-admin@example.com', 'FixtureAdminPass#2026']) {
    expect(raw).not.toContain(secret)
  }
})

it('restricts log clearing to sessions and records the actor through the tool and REST paths', async () => {
  const filter = { from: '2000-01-01', to: '2000-01-02', confirm: true }
  const invoke = (headers: Record<string, string>) => mcp('tools/call',
    { name: 'clear_runtime_logs', arguments: filter }, headers)
  const denied = await invoke(logsReadApiKeyHeader)
  expect(denied.status).toBe(403)
  expect(denied.body.error.data.code).toBe('forbidden')
  const clear = (headers: Record<string, string>) => call('/api/logs/clear',
    { method: 'POST', headers, body: JSON.stringify(filter) })
  expect((await clear({ ...sessionHeaders, origin: 'https://another.invalid' })).status).toBe(403)
  expect((await clear(logsReadHeaders)).status).toBe(403)
  const rest = await clear(sessionHeaders)
  expect(rest.status).toBe(200)
  const tool = await invoke(sessionHeaders)
  expect(tool.body.result.isError).not.toBe(true)
  for (const response of [rest, tool]) {
    const [audit] = await waitOperation(response.requestId, 'logging.clear')
    expect(audit).toMatchObject({ source: 'log', counts: { done: 0 }, actor: { type: 'admin', id: 'fixture-admin-u1', via: 'session' } })
  }
})

it('keeps policy and clear audits when the new log threshold excludes ordinary info events', async () => {
  const current = await call('/api/logs/policy', { headers: logsReadHeaders })
  const patch = (collection: unknown) => call('/api/logs/policy', { method: 'PATCH', headers: sessionHeaders,
    body: JSON.stringify({ retentionDays: current.body.retentionDays, maxBytes: current.body.maxBytes, collection }) })
  try {
    const change = await patch({ sources: { log: { enabled: true, minLevel: 'warn' } } })
    expect(change.status).toBe(200)
    const clear = await call('/api/logs/clear', { method: 'POST', headers: sessionHeaders,
      body: JSON.stringify({ from: '2000-01-01', to: '2000-01-02', confirm: true }) })
    expect(clear.status).toBe(200)
    for (const [request, operation] of [[change, 'logging.policy'], [clear, 'logging.clear']] as const) {
      const rows = await logs(new URLSearchParams({ requestId: request.requestId, source: 'log' }).toString())
      expect(rows).toMatchObject([{ operation, level: 'info', outcome: 'success', actor: { type: 'admin', id: 'fixture-admin-u1', via: 'session' } }])
    }
  } finally {
    expect((await patch(current.body.collection)).status).toBe(200)
  }
})

it('attributes a denied password change to the authenticated session', async () => {
  const currentPassword = 'incorrect-fixture-secret'
  const newPassword = 'replacement-fixture-secret'
  const denial = await call('/api/auth/change-password', { method: 'POST', headers: sessionHeaders,
    body: JSON.stringify({ currentPassword, newPassword }) })
  expect(denial.status).toBe(400)
  const [audit] = await waitOperation(denial.requestId, 'auth.password.change')
  expect(audit).toMatchObject({ source: 'auth', outcome: 'denied', actor: { type: 'admin', id: 'fixture-admin-u1', via: 'session' } })
  const raw = storedLogRows(runtime)
  expect(raw).not.toContain(currentPassword)
  expect(raw).not.toContain(newPassword)
})
