import { listAllMcpTools } from '../../support/mcp-tools'
import { afterAll, beforeAll, it, expect } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { issueFixtureApiKey } from '../../support/admin-auth'
import { qualificationExportFixture } from '../current-export/fixtures/qualification-export'

const f = qualificationExportFixture()
let mcpReadonlyKey: { id: string; key: string }
let mcpIngestionKey: { id: string; key: string }
beforeAll(async () => {
  await f.start()
  mcpReadonlyKey = await issueFixtureApiKey(f.url(''), 'mcp_readonly', 'diff-snap-ro')
  mcpIngestionKey = await issueFixtureApiKey(f.url(''), 'mcp_ingestion', 'diff-snap-ing')
}, 60000)
afterAll(async () => { await f.close() })

it('protects difference_snapshot at HTTP and SDK boundaries', async () => {
  const name = 'difference_snapshot'
  for (const auth of [undefined, 'Bearer incorrect']) {
    const response = await fetch(f.url('/mcp'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(auth ? { authorization: auth } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }) })
    expect(response.status).toBe(401)
  }
  // REST-only key on MCP is rejected with 403; mcp_readonly is rejected with 403 for create/retry.
  expect((await fetch(f.url('/mcp'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${f.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { action: 'read' } } }) })).status).toBe(403)
  expect((await fetch(f.url('/mcp'), { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${mcpReadonlyKey.key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { action: 'create' } } }) })).status).toBe(403)

  // Unauthenticated SDK handshake fails closed (401).
  const anonClient = new Client({ name: 'final-review-anon', version: '1' })
  await expect(anonClient.connect(new StreamableHTTPClientTransport(new URL(f.url('/mcp'))))).rejects.toThrow(/unauthorized|401/i)

  // Authorized MCP ingestion key discovers difference_snapshot and reaches schema validation on invalid input.
  const client = new Client({ name: 'final-review', version: '1' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(f.url('/mcp')), { requestInit: { headers: { authorization: `Bearer ${mcpIngestionKey.key}` } } }))
    expect((await listAllMcpTools(params => client.listTools(params))).tools.map(t => t.name)).toContain(name)
    const result = await client.callTool({ name, arguments: {} }).catch(error => error)
    expect(result).toMatchObject({ isError: true })
  } finally { await client.close() }
}, 60000)
