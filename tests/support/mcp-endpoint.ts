import { createMcpHandler, type McpTool } from '@nuxtjs/mcp-toolkit/server'
import { defineEventHandler } from 'h3'
import { FULL_ADMIN_SESSION_PERMISSIONS, type AdminPrincipal } from '../../layers/core/server/utils/auth-contract'
import {
  filterVisibleMcpTools,
  prepareAuthorizedMcpJsonRpc,
  rewriteMcpResponseCursors,
} from '../../layers/core/server/utils/mcp-authorization'
import { extractApiKeyHeader } from '../../layers/core/server/utils/auth-principal'

/** Mount the selected business tools on an isolated H3 router for transport tests. */
export function fixtureMcpEndpoint(tools: McpTool[], token: string, principalOverride?: AdminPrincipal) {
  const server = { name: 'isolated-business-tools', version: '1' }
  const handler = createMcpHandler({ ...server, tools })
  const toolNames = tools.map(tool => tool.name!).filter(Boolean)
  const defaultPrincipal: AdminPrincipal = principalOverride ?? {
    type: 'admin',
    id: 'fixture-admin',
    name: 'Fixture Admin',
    email: 'fixture-admin@local.test',
    via: 'api_key',
    keyId: 'fixture-key',
    permissions: { ...FULL_ADMIN_SESSION_PERMISSIONS },
  }

  return defineEventHandler(async event => {
    const extracted = extractApiKeyHeader(event.req.headers)
    if (extracted.kind === 'conflict') {
      return new Response(JSON.stringify({ error: { code: 'ambiguous_credentials', message: 'Conflicting Authorization and X-API-Key headers' } }), {
        status: 400,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
    }
    if (extracted.kind !== 'key' || !token || extracted.key !== token) {
      return new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'Authentication required' } }), {
        status: 401,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'www-authenticate': 'Bearer realm="mcp"',
        },
      })
    }

    event.context.authPrincipal = defaultPrincipal
    const visible = [...filterVisibleMcpTools(toolNames, defaultPrincipal)]
    event.req.headers.set('x-mcp-tools', visible.join(','))

    let cursorBindings: Map<string | number, string> | undefined
    let fallbackCursorFp: string | undefined
    const isJson = event.req.method.toUpperCase() === 'POST'
      && (event.req.headers.get('content-type') ?? '').toLowerCase().includes('json')
    if (isJson) {
      const rawText = await event.req.text()
      let body: unknown
      try { body = rawText ? JSON.parse(rawText) : undefined } catch { body = undefined }
      let nextBodyText = rawText
      if (body !== undefined) {
        const prepared = prepareAuthorizedMcpJsonRpc({
          body,
          principal: defaultPrincipal,
          effectiveToolNames: visible,
        })
        if (!prepared.ok) return prepared.response
        cursorBindings = prepared.fingerprintsById
        fallbackCursorFp = prepared.fallbackFingerprint
        if (prepared.bodyRewritten) {
          nextBodyText = JSON.stringify(prepared.rewrittenBody)
        }
      }
      const nextHeaders = new Headers(event.req.headers)
      nextHeaders.delete('content-length')
      Object.defineProperty(event, 'req', {
        value: new Request(event.req.url, {
          method: event.req.method,
          headers: nextHeaders,
          body: nextBodyText,
        }),
        configurable: true,
      })
    }

    const response = await handler(event)
    if (cursorBindings && (cursorBindings.size > 0 || fallbackCursorFp)) {
      return rewriteMcpResponseCursors(response as Response, cursorBindings, fallbackCursorFp)
    }
    return response
  })
}
