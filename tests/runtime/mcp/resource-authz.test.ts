import { createMcpHandler, defineMcpPrompt, defineMcpResource } from '@nuxtjs/mcp-toolkit/server'
import { H3, defineEventHandler } from 'h3'
import { describe, expect, it } from 'vitest'
import {
  AUTH_API_KEY_PRESETS,
  FULL_ADMIN_SESSION_PERMISSIONS,
  type AdminPrincipal,
} from '../../../layers/core/server/utils/auth-contract'
import { authorizePrincipal, extractApiKeyHeader } from '../../../layers/core/server/utils/auth-principal'
import {
  authorizeMcpPromptName,
  authorizeMcpResourceUri,
  prepareAuthorizedMcpJsonRpc,
  rewriteMcpResponseCursors,
  type McpPromptPolicy,
  type McpResourcePolicy,
} from '../../../layers/core/server/utils/mcp-authorization'

/**
 * Test-only isolated Resource / ResourceTemplate / Prompt fixture (ADR 2026-12-06 §5.3).
 *
 * Boundary: the production app currently registers 0 MCP Resources/Templates/Prompts.
 * This isolated fixture mounts real `createMcpHandler` definitions (>50 items so h3-mcp's
 * 50-item pagination fires naturally) behind the exact same shared authorization and
 * permission-bound cursor helpers used by `server/roster-mcp-http.ts`.
 */

const RESOURCE_POLICIES: McpResourcePolicy[] = [
  { match: uri => uri.startsWith('business://') || uri.startsWith('tpl://business/'), requirement: { permission: 'business:read' } },
  { match: uri => uri.startsWith('logs://') || uri.startsWith('tpl://logs/'), requirement: { permission: 'logs:read' } },
]

const PROMPT_POLICIES: McpPromptPolicy[] = [
  { name: 'business_summary', requirement: { permission: 'business:read' } },
  { name: 'logs_digest', requirement: { permission: 'logs:read' } },
]

function buildFixtureServer() {
  const businessResources = Array.from({ length: 52 }, (_, i) =>
    defineMcpResource({
      name: `business-item-${i + 1}`,
      uri: `business://items/${i + 1}`,
      handler: (uri, event) => {
        const principal = (event.context.authPrincipal ?? { type: 'anonymous' }) as AdminPrincipal
        const check = authorizeMcpResourceUri(principal, uri.toString(), RESOURCE_POLICIES)
        if (!check.ok) throw Object.assign(new Error(check.message), { statusCode: check.status })
        return { contents: [{ uri: uri.toString(), text: `business-body-${i + 1}` }] }
      },
    }),
  )
  const logResources = Array.from({ length: 3 }, (_, i) =>
    defineMcpResource({
      name: `log-entry-${i + 1}`,
      uri: `logs://entries/${i + 1}`,
      handler: (uri, event) => {
        const principal = (event.context.authPrincipal ?? { type: 'anonymous' }) as AdminPrincipal
        const check = authorizeMcpResourceUri(principal, uri.toString(), RESOURCE_POLICIES)
        if (!check.ok) throw Object.assign(new Error(check.message), { statusCode: check.status })
        return { contents: [{ uri: uri.toString(), text: `log-body-${i + 1}` }] }
      },
    }),
  )

  const businessTemplates = Array.from({ length: 52 }, (_, i) =>
    defineMcpResource({
      name: `business-tpl-${i + 1}`,
      uriTemplate: `tpl://business/group-${i + 1}/{id}`,
      handler: (uri, variables, event) => {
        const principal = (event.context.authPrincipal ?? { type: 'anonymous' }) as AdminPrincipal
        const check = authorizeMcpResourceUri(principal, uri.toString(), RESOURCE_POLICIES)
        if (!check.ok) throw Object.assign(new Error(check.message), { statusCode: check.status })
        return { contents: [{ uri: uri.toString(), text: `tpl-business-${i + 1}:${variables.id}` }] }
      },
    }),
  )
  const logTemplates = Array.from({ length: 3 }, (_, i) =>
    defineMcpResource({
      name: `log-tpl-${i + 1}`,
      uriTemplate: `tpl://logs/stream-${i + 1}/{id}`,
      handler: (uri, variables, event) => {
        const principal = (event.context.authPrincipal ?? { type: 'anonymous' }) as AdminPrincipal
        const check = authorizeMcpResourceUri(principal, uri.toString(), RESOURCE_POLICIES)
        if (!check.ok) throw Object.assign(new Error(check.message), { statusCode: check.status })
        return { contents: [{ uri: uri.toString(), text: `tpl-logs-${i + 1}:${variables.id}` }] }
      },
    }),
  )

  const prompts = [
    defineMcpPrompt({
      name: 'business_summary',
      handler: event => {
        const principal = (event.context.authPrincipal ?? { type: 'anonymous' }) as AdminPrincipal
        const check = authorizeMcpPromptName(principal, 'business_summary', PROMPT_POLICIES)
        if (!check.ok) throw Object.assign(new Error(check.message), { statusCode: check.status })
        return { messages: [{ role: 'user', content: { type: 'text', text: 'business-prompt-ok' } }] }
      },
    }),
    defineMcpPrompt({
      name: 'logs_digest',
      handler: event => {
        const principal = (event.context.authPrincipal ?? { type: 'anonymous' }) as AdminPrincipal
        const check = authorizeMcpPromptName(principal, 'logs_digest', PROMPT_POLICIES)
        if (!check.ok) throw Object.assign(new Error(check.message), { statusCode: check.status })
        return { messages: [{ role: 'user', content: { type: 'text', text: 'logs-prompt-ok' } }] }
      },
    }),
  ]

  const allResources = [...businessResources, ...logResources, ...businessTemplates, ...logTemplates]
  const principals = new Map<string, AdminPrincipal>()

  const makeKey = (token: string, keyId: string, preset: keyof typeof AUTH_API_KEY_PRESETS) => {
    principals.set(token, {
      type: 'admin',
      id: 'admin-fixture',
      name: 'Fixture Admin',
      email: 'fixture@local.test',
      via: 'api_key',
      keyId,
      permissions: Object.fromEntries(
        Object.entries(AUTH_API_KEY_PRESETS[preset].permissions).map(([k, v]) => [k, [...v]]),
      ),
    })
  }

  makeKey('tok-readonly', 'k-ro', 'mcp_readonly')
  makeKey('tok-logs', 'k-logs', 'ops_logs_read')
  makeKey('tok-rest', 'k-rest', 'rest_readonly')
  principals.set('tok-session', {
    type: 'admin',
    id: 'admin-fixture',
    name: 'Fixture Admin',
    email: 'fixture@local.test',
    via: 'session',
    permissions: { ...FULL_ADMIN_SESSION_PERMISSIONS },
  })

  // Dynamic per-principal catalog selection matching production authorization rules.
  const handlerFor = (principal: AdminPrincipal) => {
    const allowedResources = allResources.filter(res => {
      const def = res as { uri?: string; uriTemplate?: string }
      const uri = def.uri ?? def.uriTemplate ?? ''
      return authorizeMcpResourceUri(principal, uri, RESOURCE_POLICIES).ok
    })
    const allowedPrompts = prompts.filter(p => authorizeMcpPromptName(principal, p.name, PROMPT_POLICIES).ok)
    return createMcpHandler({
      name: 'isolated-resource-fixture',
      version: '1.0.0',
      resources: allowedResources,
      prompts: allowedPrompts,
    })
  }

  const app = new H3()
  app.all('/mcp', defineEventHandler(async event => {
    const extracted = extractApiKeyHeader(event.req.headers)
    if (extracted.kind !== 'key') {
      return new Response(JSON.stringify({ error: { code: 'unauthorized' } }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="mcp"', 'cache-control': 'no-store' },
      })
    }
    const principal = principals.get(extracted.key)
    if (!principal) {
      return new Response(JSON.stringify({ error: { code: 'invalid_api_key' } }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="mcp"', 'cache-control': 'no-store' },
      })
    }
    const surface = authorizePrincipal(principal, { surface: 'mcp' })
    if (!surface.ok) {
      return new Response(JSON.stringify({ error: { code: 'forbidden' } }), {
        status: 403,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      })
    }
    event.context.authPrincipal = principal

    let body: unknown
    try { body = await event.req.clone().json() } catch { body = undefined }
    let forwardedEvent = event
    let cursorBindings: Map<string | number, string> | undefined
    let fallbackCursorFp: string | undefined

    if (body !== undefined) {
      const prepared = prepareAuthorizedMcpJsonRpc({
        body,
        principal,
        resourcePolicies: RESOURCE_POLICIES,
        promptPolicies: PROMPT_POLICIES,
      })
      if (!prepared.ok) return prepared.response
      cursorBindings = prepared.fingerprintsById
      fallbackCursorFp = prepared.fallbackFingerprint
      if (prepared.bodyRewritten) {
        const nextHeaders = new Headers(event.req.headers)
        nextHeaders.delete('content-length')
        Object.defineProperty(event, 'req', {
          value: new Request(event.req.url, {
            method: event.req.method,
            headers: nextHeaders,
            body: JSON.stringify(prepared.rewrittenBody),
          }),
          configurable: true,
        })
      }
    }

    const response = await handlerFor(principal)(event) as Response
    if (cursorBindings && (cursorBindings.size > 0 || fallbackCursorFp)) {
      return rewriteMcpResponseCursors(response, cursorBindings, fallbackCursorFp)
    }
    return response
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
        ...(token ? { authorization: `Bearer ${token}` } : {}),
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

  return { rpc, principals }
}

describe('MCP 隔离 Resource / Template / Prompt 授权夹具 (ADR §5.3)', () => {
  it('匿名返回 401，仅 rest 面 Key 返回 403', async () => {
    const { rpc } = buildFixtureServer()
    const anon = await rpc('resources/list')
    expect(anon.status).toBe(401)
    expect(anon.headers.get('www-authenticate')).toBe('Bearer realm="mcp"')

    const rest = await rpc('resources/list', {}, 'tok-rest')
    expect(rest.status).toBe(403)
  })

  it('resources/list 与 resources/templates/list 按权限分页，降权拒绝旧游标，撤销返回 401', async () => {
    const { rpc, principals } = buildFixtureServer()

    // Page 1 & Page 2 for mcp_readonly (52 business resources, 0 log resources)
    const p1 = await rpc('resources/list', {}, 'tok-readonly')
    expect(p1.status).toBe(200)
    expect(p1.body.result.resources).toHaveLength(50)
    expect(p1.body.result.nextCursor).toMatch(/^v1\.50\.[a-f0-9]{16}$/)

    const p2 = await rpc('resources/list', { cursor: p1.body.result.nextCursor }, 'tok-readonly')
    expect(p2.status).toBe(200)
    expect(p2.body.result.resources).toHaveLength(2)
    expect(p2.body.result.nextCursor).toBeUndefined()
    const allUris = [...p1.body.result.resources, ...p2.body.result.resources].map((r: { uri: string }) => r.uri)
    expect(allUris.every(uri => uri.startsWith('business://'))).toBe(true)

    // Templates pagination (52 business templates)
    const tp1 = await rpc('resources/templates/list', {}, 'tok-readonly')
    expect(tp1.status).toBe(200)
    expect(tp1.body.result.resourceTemplates).toHaveLength(50)
    expect(tp1.body.result.nextCursor).toMatch(/^v1\.50\.[a-f0-9]{16}$/)
    const tp2 = await rpc('resources/templates/list', { cursor: tp1.body.result.nextCursor }, 'tok-readonly')
    expect(tp2.status).toBe(200)
    expect(tp2.body.result.resourceTemplates).toHaveLength(2)

    // Downgrade tok-readonly -> remove business:read; reusing old cursor must be rejected (400 invalid_cursor)
    principals.set('tok-readonly', {
      ...principals.get('tok-readonly')!,
      permissions: { surface: ['mcp'], files: ['read'] },
    })
    const downgraded = await rpc('resources/list', { cursor: p1.body.result.nextCursor }, 'tok-readonly')
    expect(downgraded.status).toBe(400)
    expect(downgraded.body.error.data.code).toBe('invalid_cursor')

    const downgradedTpl = await rpc('resources/templates/list', { cursor: tp1.body.result.nextCursor }, 'tok-readonly')
    expect(downgradedTpl.status).toBe(400)
    expect(downgradedTpl.body.error.data.code).toBe('invalid_cursor')

    // Revoke tok-readonly -> reusing old cursor immediately returns 401
    principals.delete('tok-readonly')
    const revoked = await rpc('resources/list', { cursor: p1.body.result.nextCursor }, 'tok-readonly')
    expect(revoked.status).toBe(401)
  })

  it('resources/read 与 prompts/get 执行期按 URI / Prompt 复核权限，仅知 URI 不能越权读取', async () => {
    const { rpc } = buildFixtureServer()

    // mcp_readonly can read business://items/1 and tpl://business/group-1/42, cannot read logs://entries/1
    const okBusiness = await rpc('resources/read', { uri: 'business://items/1' }, 'tok-readonly')
    expect(okBusiness.status).toBe(200)
    expect(okBusiness.body.result.contents[0].text).toBe('business-body-1')

    const okTemplate = await rpc('resources/read', { uri: 'tpl://business/group-1/42' }, 'tok-readonly')
    expect(okTemplate.status).toBe(200)
    expect(okTemplate.body.result.contents[0].text).toBe('tpl-business-1:42')

    const deniedLogs = await rpc('resources/read', { uri: 'logs://entries/1' }, 'tok-readonly')
    expect(deniedLogs.status).toBe(403)

    // ops_logs_read can read logs://entries/1, cannot read business://items/1
    const okLogs = await rpc('resources/read', { uri: 'logs://entries/1' }, 'tok-logs')
    expect(okLogs.status).toBe(200)
    expect(okLogs.body.result.contents[0].text).toBe('log-body-1')

    const deniedBusiness = await rpc('resources/read', { uri: 'business://items/1' }, 'tok-logs')
    expect(deniedBusiness.status).toBe(403)

    // prompts/list & prompts/get
    const listPromptsRo = await rpc('prompts/list', {}, 'tok-readonly')
    expect(listPromptsRo.status).toBe(200)
    expect(listPromptsRo.body.result.prompts.map((p: { name: string }) => p.name)).toEqual(['business_summary'])

    const okPrompt = await rpc('prompts/get', { name: 'business_summary' }, 'tok-readonly')
    expect(okPrompt.status).toBe(200)
    const deniedPrompt = await rpc('prompts/get', { name: 'logs_digest' }, 'tok-readonly')
    expect(deniedPrompt.status).toBe(403)
  })
})
