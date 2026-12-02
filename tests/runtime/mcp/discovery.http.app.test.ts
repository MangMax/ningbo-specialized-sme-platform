import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { MCP_PROTOCOL_VERSIONS } from '../../../layers/core/lib/logging/contract'
import { MCP_WRITE_TOOLS } from '../../../server/mcp-access-policy'
import { listAllMcpTools } from '../../support/mcp-tools'
import { nativeAppAdapter } from '../../support/native-app'

const dir = mkdtempSync(join(tmpdir(), 'mcp-discovery-'))
const token = 'discovery-test-token'
const app = nativeAppAdapter({ dir, token })
const version = '2026-07-28'

beforeAll(async () => {
  vi.stubEnv('NUXT_MCP_TOKEN', token)
  await app.start()
}, 60_000)

afterAll(async () => {
  try {
    await app.close()
  } finally {
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  }
})

type RequestOptions = { name?: string; arguments?: Record<string, unknown>; cursor?: string; token?: string; selectedTools?: string }
async function modernRpc(endpoint: string, method: string, options: RequestOptions = {}) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': version,
      'Mcp-Method': method,
      ...(options.name && { 'Mcp-Name': options.name }),
      ...(options.token && { authorization: `Bearer ${options.token}` }),
      ...(options.selectedTools && { 'X-MCP-Tools': options.selectedTools }),
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method,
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
  expect(response.status, `${text}\n${app.output}`).toBe(200)
  const data = response.headers.get('content-type')?.includes('text/event-stream')
    ? text.split(/\r?\n/).filter(line => line.startsWith('data: ')).at(-1)?.slice(6)
    : text
  const reply = JSON.parse(data ?? '')
  expect(reply.error).toBeUndefined()
  expect(reply).toMatchObject({ jsonrpc: '2.0', id: 1 })
  expect(reply.result?.resultType).toBe('complete')
  return reply.result
}

async function listToolNames(options: Pick<RequestOptions, 'token' | 'selectedTools'> = {}) {
  const { tools } = await listAllMcpTools<{ tools: { name: string }[]; nextCursor?: string }>(({ cursor }) =>
    modernRpc(app.url('/mcp'), 'tools/list', { ...options, cursor }))
  return tools.map(tool => tool.name)
}

it('follows the public catalog and server card to a working MCP endpoint without a handshake', async () => {
  const catalog = await fetch(app.url('/.well-known/ai-catalog.json'))
  expect(catalog.status).toBe(200)
  expect(catalog.headers.get('content-type')).toContain('application/ai-catalog+json')
  const { entries } = await catalog.json()
  const entry = entries.find((item: { url: string }) => item.url === app.url('/mcp/server-card'))
  expect(entry).toMatchObject({ type: 'application/mcp-server-card+json' })

  const card = await fetch(entry.url)
  expect(card.status).toBe(200)
  expect(card.headers.get('content-type')).toContain('application/mcp-server-card+json')
  const metadata = await card.json()
  expect(metadata.remotes).toEqual([{ type: 'streamable-http', url: app.url('/mcp') }])
  const serialized = JSON.stringify(metadata)
  for (const name of MCP_WRITE_TOOLS) expect(serialized).not.toContain(name)

  const endpoint = metadata.remotes[0].url
  const discovery = await modernRpc(endpoint, 'server/discover')
  expect(discovery).toMatchObject({
    supportedVersions: expect.arrayContaining([version]),
    capabilities: { tools: {} },
    _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'spztx-roster-board' } },
  })
  const historicalVersions = ['2024-11-05', '2024-10-07']
  expect(new Set(MCP_PROTOCOL_VERSIONS)).toEqual(new Set([...discovery.supportedVersions, ...historicalVersions]))
  const result = await modernRpc(endpoint, 'tools/call', { name: 'get_platform_capabilities' })
  expect(result.isError).not.toBe(true)
  expect(JSON.parse(result.content[0].text)).toMatchObject({ credentialInput: false, limits: { maxPageSize: 50 } })
})

it('lists protected tools only for authorized modern protocol requests', async () => {
  const authorizedNames = await listToolNames({ token })
  const publicNames = await listToolNames()
  expect(publicNames).toContain('get_platform_capabilities')
  expect(authorizedNames).toEqual(expect.arrayContaining(publicNames))
  expect(authorizedNames.filter(name => !publicNames.includes(name)).sort()).toEqual([...MCP_WRITE_TOOLS].sort())
})

it('limits anonymous header selections to public tools', async () => {
  expect(await listToolNames({ selectedTools: 'clear_runtime_logs' })).toEqual([])
  expect(await listToolNames({ selectedTools: 'clear_runtime_logs,get_platform_capabilities' })).toEqual(['get_platform_capabilities'])
})

it('returns receipt field errors through the modern tools/call result', async () => {
  const result = await modernRpc(app.url('/mcp'), 'tools/call', {
    name: 'list_roster_import_items', arguments: { batchId: 1, pageSize: 51 }, token,
  })
  expect(result).toMatchObject({
    resultType: 'complete', isError: true,
    content: [{
      type: 'text',
      text: 'MCP error -32602: Input validation error: Invalid arguments for tool list_roster_import_items: Too big: expected number to be <=50 at pageSize',
    }],
  })
})
