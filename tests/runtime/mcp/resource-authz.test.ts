import { createMcpHandler, defineMcpPrompt, defineMcpResource } from '@nuxtjs/mcp-toolkit/server'
import { H3 } from 'h3'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { fixtureRestSession } from '../../support/fixture-rest-auth'
import { closePostgresAuthDb, usePostgresAuthDb } from '../../../db/postgresql/auth-client'
import { createAdminApiKey, type ApiKeyCreatorAuthLike } from '../../../layers/core/server/utils/auth-api-keys'
import {
  type McpPromptPolicy,
  type McpResourcePolicy,
} from '../../../server/mcp-access-policy'
import { createRosterMcpHttpHandler } from '../../../server/mcp-http-handler'

const dir = await mkdtemp(join(tmpdir(), 'mcp-resource-auth-'))
let postgres: Awaited<ReturnType<typeof postgresRuntimeFixture>>
let cookie: string
let readKey: Awaited<ReturnType<typeof createAdminApiKey>>
let logKey: string
let restKey: string
const issueKey = (preset: 'mcp_readonly' | 'ops_logs_read' | 'rest_readonly') => createAdminApiKey(
  (globalThis as unknown as { ensureServerAuth(): ApiKeyCreatorAuthLike }).ensureServerAuth(), { userId: 'fixture-admin-u1', name: preset, preset, expiresInSeconds: null },
)
beforeAll(async () => {
  postgres = await postgresRuntimeFixture({ dir })
  vi.stubEnv('NUXT_POSTGRES_DIRECTORY_URL', postgres.url)
  cookie = (await fixtureRestSession()).cookie
  logKey = (await issueKey('ops_logs_read')).key
  restKey = (await issueKey('rest_readonly')).key
})
beforeEach(async () => { readKey = await issueKey('mcp_readonly') })
afterAll(async () => {
  await closePostgresAuthDb()
  postgres?.close()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await rm(dir, { recursive: true, force: true })
})

const FIXTURE_RESOURCE_POLICIES: readonly McpResourcePolicy[] = [
  { match: uri => uri.startsWith('business://') || uri.startsWith('tpl://business/'), requirement: { permission: 'business:read' } },
  { match: uri => uri.startsWith('logs://') || uri.startsWith('tpl://logs/'), requirement: { permission: 'logs:read' } },
]

const extraLogPrompts = Array.from({ length: 50 }, (_, i) => `log_report_${i + 1}`)
const FIXTURE_PROMPT_POLICIES: readonly McpPromptPolicy[] = [
  { name: 'business_summary', requirement: { permission: 'business:read' } },
  { name: 'logs_digest', requirement: { permission: 'logs:read' } },
  ...extraLogPrompts.map(name => ({ name, requirement: { permission: 'logs:read' as const } })),
]

function buildFixtureServer(options: { includePolicies?: boolean } = {}) {
  const { includePolicies = true } = options
  const invokedHandlers: string[] = []

  const businessResources = Array.from({ length: 52 }, (_, i) =>
    defineMcpResource({
      name: `business-item-${i + 1}`,
      uri: `business://items/${i + 1}`,
      handler: uri => {
        invokedHandlers.push(uri.toString())
        return { contents: [{ uri: uri.toString(), text: `business-body-${i + 1}` }] }
      },
    }),
  )
  const logResources = Array.from({ length: 3 }, (_, i) =>
    defineMcpResource({
      name: `log-entry-${i + 1}`,
      uri: `logs://entries/${i + 1}`,
      handler: uri => {
        invokedHandlers.push(uri.toString())
        return { contents: [{ uri: uri.toString(), text: `log-body-${i + 1}` }] }
      },
    }),
  )

  const businessTemplates = Array.from({ length: 52 }, (_, i) =>
    defineMcpResource({
      name: `business-tpl-${i + 1}`,
      uriTemplate: `tpl://business/group-${i + 1}/{id}`,
      handler: (uri, variables) => {
        invokedHandlers.push(uri.toString())
        return { contents: [{ uri: uri.toString(), text: `tpl-business-${i + 1}:${variables.id}` }] }
      },
    }),
  )
  const logTemplates = Array.from({ length: 3 }, (_, i) =>
    defineMcpResource({
      name: `log-tpl-${i + 1}`,
      uriTemplate: `tpl://logs/stream-${i + 1}/{id}`,
      handler: (uri, variables) => {
        invokedHandlers.push(uri.toString())
        return { contents: [{ uri: uri.toString(), text: `tpl-logs-${i + 1}:${variables.id}` }] }
      },
    }),
  )

  const prompts = [
    ...extraLogPrompts.map(name => defineMcpPrompt({ name, handler: () => ({ messages: [] }) })),
    defineMcpPrompt({
      name: 'business_summary',
      handler: () => {
        invokedHandlers.push('prompt:business_summary')
        return { messages: [{ role: 'user', content: { type: 'text', text: 'business-prompt-ok' } }] }
      },
    }),
    defineMcpPrompt({
      name: 'logs_digest',
      handler: () => {
        invokedHandlers.push('prompt:logs_digest')
        return { messages: [{ role: 'user', content: { type: 'text', text: 'logs-prompt-ok' } }] }
      },
    }),
  ]

  // Single unfiltered MCP engine containing all example resources, templates, and prompts.
  const unfilteredEngine = new H3()
  unfilteredEngine.all('/mcp', createMcpHandler({
    name: 'isolated-resource-fixture',
    version: '1.0.0',
    resources: [...businessResources, ...logResources, ...businessTemplates, ...logTemplates],
    prompts,
  }))

  // Mount the exact production `/mcp` HTTP handler factory.
  const app = new H3()
  app.all('/mcp', createRosterMcpHttpHandler({
    server: {
      definitions: [],
      fetch: req => unfilteredEngine.fetch(req),
    },
    ...(includePolicies
      ? { resourcePolicies: FIXTURE_RESOURCE_POLICIES, promptPolicies: FIXTURE_PROMPT_POLICIES }
      : {}),
  }))

  async function rpc(method: string, params: Record<string, unknown> = {}, token?: string) {
    const res = await app.fetch(new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2026-07-28',
        'Mcp-Method': method,
        ...(typeof params.uri === 'string' ? { 'Mcp-Name': params.uri } : typeof params.name === 'string' ? { 'Mcp-Name': params.name } : {}),
        ...(token === 'session' ? { cookie, origin: 'http://localhost', 'sec-fetch-site': 'same-origin' } : token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientInfo': { name: 'resource-fixture', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
          ...params,
        },
      }),
    }))
    const text = await res.text()
    const payload = res.headers.get('content-type')?.includes('text/event-stream')
      ? text.split(/\r?\n/).filter(l => l.startsWith('data: ')).at(-1)?.slice(6) ?? ''
      : text
    return { status: res.status, headers: res.headers, body: payload ? JSON.parse(payload) : null }
  }

  return { rpc, invokedHandlers }
}

describe('MCP 隔离 Resource / Template / Prompt 授权夹具 (生产 /mcp 装配, ADR §5.3)', () => {
  it('匿名返回 401，仅 rest 面 Key 返回 403', async () => {
    const { rpc } = buildFixtureServer()
    const anon = await rpc('resources/list')
    expect(anon.status).toBe(401)
    expect(anon.headers.get('www-authenticate')).toBe('Bearer realm="mcp"')

    const rest = await rpc('resources/list', {}, restKey)
    expect(rest.status).toBe(403)
  })

  it('resources/list 与 resources/templates/list 经生产守卫过滤并分页，降权拒绝旧游标，撤销返回 401', async () => {
    const { rpc } = buildFixtureServer()

    // Page 1 & Page 2 for mcp_readonly (52 business resources, 0 log resources out of 55 engine items)
    const p1 = await rpc('resources/list', {}, readKey.key)
    expect(p1.status).toBe(200)
    expect(p1.body.result.resources).toHaveLength(50)
    expect(p1.body.result.nextCursor).toMatch(/^v1\.50\.[a-f0-9]{16}$/)

    const p2 = await rpc('resources/list', { cursor: p1.body.result.nextCursor }, readKey.key)
    expect(p2.status).toBe(200)
    expect(p2.body.result.resources).toHaveLength(2)
    expect(p2.body.result.nextCursor).toBeUndefined()
    const allUris = [...p1.body.result.resources, ...p2.body.result.resources].map((r: { uri: string }) => r.uri)
    expect(allUris).toHaveLength(52)
    expect(allUris.every(uri => uri.startsWith('business://'))).toBe(true)

    // ops_logs_read sees only the 3 log resources (none of the 52 business resources)
    const logsList = await rpc('resources/list', {}, logKey)
    expect(logsList.status).toBe(200)
    expect(logsList.body.result.resources).toHaveLength(3)
    expect(logsList.body.result.nextCursor).toBeUndefined()
    expect(logsList.body.result.resources.every((r: { uri: string }) => r.uri.startsWith('logs://'))).toBe(true)

    // Templates pagination (52 business templates, 0 log templates)
    const tp1 = await rpc('resources/templates/list', {}, readKey.key)
    expect(tp1.status).toBe(200)
    expect(tp1.body.result.resourceTemplates).toHaveLength(50)
    expect(tp1.body.result.nextCursor).toMatch(/^v1\.50\.[a-f0-9]{16}$/)
    const tp2 = await rpc('resources/templates/list', { cursor: tp1.body.result.nextCursor }, readKey.key)
    expect(tp2.status).toBe(200)
    expect(tp2.body.result.resourceTemplates).toHaveLength(2)
    expect(tp2.body.result.nextCursor).toBeUndefined()

    // Downgrade tok-readonly -> remove business:read; reusing old cursor must be rejected (400 invalid_cursor)
    await usePostgresAuthDb().$client.query('UPDATE business.auth_api_key SET permissions = $1 WHERE id = $2',
      [JSON.stringify({ surface: ['mcp'], files: ['read'] }), readKey.id])
    const downgraded = await rpc('resources/list', { cursor: p1.body.result.nextCursor }, readKey.key)
    expect(downgraded.status).toBe(400)
    expect(downgraded.body.error.data.code).toBe('invalid_cursor')

    const downgradedTpl = await rpc('resources/templates/list', { cursor: tp1.body.result.nextCursor }, readKey.key)
    expect(downgradedTpl.status).toBe(400)
    expect(downgradedTpl.body.error.data.code).toBe('invalid_cursor')

    // Revoke tok-readonly -> reusing old cursor immediately returns 401
    await usePostgresAuthDb().$client.query('UPDATE business.auth_api_key SET enabled = false WHERE id = $1', [readKey.id])
    const revoked = await rpc('resources/list', { cursor: p1.body.result.nextCursor }, readKey.key)
    expect(revoked.status).toBe(401)
  })

  it('resources/read 与 prompts/get 执行期经生产守卫复核权限，越权请求不会触发底层 handler', async () => {
    const { rpc, invokedHandlers } = buildFixtureServer()

    // mcp_readonly can read business://items/1 and tpl://business/group-1/42, cannot read logs://entries/1
    const okBusiness = await rpc('resources/read', { uri: 'business://items/1' }, readKey.key)
    expect(okBusiness.status).toBe(200)
    expect(okBusiness.body.result.contents[0].text).toBe('business-body-1')

    const okTemplate = await rpc('resources/read', { uri: 'tpl://business/group-1/42' }, readKey.key)
    expect(okTemplate.status).toBe(200)
    expect(okTemplate.body.result.contents[0].text).toBe('tpl-business-1:42')

    const deniedLogs = await rpc('resources/read', { uri: 'logs://entries/1' }, readKey.key)
    expect(deniedLogs.status).toBe(403)
    expect(invokedHandlers).not.toContain('logs://entries/1')

    // ops_logs_read can read logs://entries/1, cannot read business://items/1
    const okLogs = await rpc('resources/read', { uri: 'logs://entries/1' }, logKey)
    expect(okLogs.status).toBe(200)
    expect(okLogs.body.result.contents[0].text).toBe('log-body-1')

    const deniedBusiness = await rpc('resources/read', { uri: 'business://items/2' }, logKey)
    expect(deniedBusiness.status).toBe(403)
    expect(invokedHandlers).not.toContain('business://items/2')

    // prompts/list & prompts/get
    const listPromptsRo = await rpc('prompts/list', {}, readKey.key)
    expect(listPromptsRo.status).toBe(200)
    expect(listPromptsRo.body.result.prompts.map((p: { name: string }) => p.name)).toEqual(['business_summary'])

    const logPrompts = await rpc('prompts/list', {}, logKey)
    expect(logPrompts.body.result.prompts).toHaveLength(50)
    const remaining = await rpc('prompts/list', { cursor: logPrompts.body.result.nextCursor }, logKey)
    expect(remaining.body.result.nextCursor).toBeUndefined()
    const listed = [...logPrompts.body.result.prompts, ...remaining.body.result.prompts].map((item: { name: string }) => item.name)
    expect(listed.sort()).toEqual([...extraLogPrompts, 'logs_digest'].sort())

    const okPrompt = await rpc('prompts/get', { name: 'business_summary' }, readKey.key)
    expect(okPrompt.status).toBe(200)
    const deniedPrompt = await rpc('prompts/get', { name: 'logs_digest' }, readKey.key)
    expect(deniedPrompt.status).toBe(403)
    expect(invokedHandlers).not.toContain('prompt:logs_digest')
  })

  it('未声明策略时生产默认 fail-closed：目录过滤为空且读取/获取返回 403', async () => {
    const { rpc, invokedHandlers } = buildFixtureServer({ includePolicies: false })

    const resList = await rpc('resources/list', {}, 'session')
    expect(resList.status).toBe(200)
    expect(resList.body.result.resources).toEqual([])

    const tplList = await rpc('resources/templates/list', {}, 'session')
    expect(tplList.status).toBe(200)
    expect(tplList.body.result.resourceTemplates).toEqual([])

    const promptList = await rpc('prompts/list', {}, 'session')
    expect(promptList.status).toBe(200)
    expect(promptList.body.result.prompts).toEqual([])

    const readDenied = await rpc('resources/read', { uri: 'business://items/1' }, 'session')
    expect(readDenied.status).toBe(403)
    const promptDenied = await rpc('prompts/get', { name: 'business_summary' }, 'session')
    expect(promptDenied.status).toBe(403)
    expect(invokedHandlers).toEqual([])
  })
})
