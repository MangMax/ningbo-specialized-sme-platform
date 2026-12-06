import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { nativeAppAdapter } from '../../support/native-app'
import { issueFixtureApiKey } from '../../support/admin-auth'

const dir = mkdtempSync(join(tmpdir(), 'archive-list-mcp-'))
const app = nativeAppAdapter({ dir, token: 'archive-list-fixture' })
const client = new Client({ name: 'archive-list-test', version: '1' })

beforeAll(async () => {
  await app.start()
  const mcpKey = await issueFixtureApiKey(app.url(''), 'mcp_readonly', 'archive-list-mcp-ro')
  await client.connect(new StreamableHTTPClientTransport(new URL(app.url('/mcp')), {
    requestInit: { headers: { authorization: `Bearer ${mcpKey.key}` } },
  }))
}, 60_000)

afterAll(async () => {
  try {
    await client.close()
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it.each([
  'list_platform_declarations',
  'list_platform_recognized_directory',
  'list_platform_business_processes',
])('%s ignores unrecognized filters and applies the requested page size', async (name) => {
  const result = await client.callTool({ name, arguments: { pageSize: 1, unusedFilter: true } })
  expect(result.isError).not.toBe(true)
  expect(result.structuredContent).toMatchObject({ view: 'records', page: 1, pageSize: 1, total: 0, rows: [] })
})
