import { assertBodySize, defineEventHandler } from 'h3'
import { validateRosterMcpRequest } from '../layers/sme-roster/server/modules/sme-roster/mcp'
import { runtimeLogPolicyRpcError } from '../layers/core/server/utils/logging-mcp'
import { requestLogContext } from '../layers/core/lib/logging'
import { applyMcpLogMetadata } from '../layers/core/server/utils/mcp-log-context'
import { isRuntimeLogMcpTool } from '../layers/core/server/utils/define-application-mcp-tool'
import { logSemanticOperation } from '../layers/core/server/utils/semantic-operation-log'
import type { AdminPrincipal } from '../layers/core/server/utils/auth-contract'
import {
  requireAdminPrincipal,
  setEventAuthPrincipal,
} from '../layers/core/server/utils/auth-principal'
import {
  MCP_CATALOG_PAGE_SIZE,
  mcpJsonRpcErrorResponse,
  MCP_PROMPT_AUTH_POLICIES,
  MCP_RESOURCE_AUTH_POLICIES,
  MCP_TOOL_AUTH_POLICIES,
  authorizeMcpPromptName,
  authorizeMcpResourceUri,
  encodeMcpBoundCursor,
  filterVisibleMcpTools,
  prepareAuthorizedMcpJsonRpc,
  rewriteMcpResponseCursors,
  type McpFilteredCatalogMethod,
  type McpPromptPolicy,
  type McpResourcePolicy,
  type McpToolPolicy,
  type PreparedCatalogListRequest,
} from './mcp-access-policy'

const MCP_BODY_LIMIT = 4 * 1024 * 1024

type McpRequest = {
  jsonrpc?: unknown
  id?: unknown
  method?: string
  params?: { name?: string; arguments?: unknown; cursor?: unknown; uri?: unknown; [key: string]: unknown }
}

export interface McpServerAdapter {
  definitions?: readonly { kind: string; name: string }[]
  fetch: (request: Request, context?: Record<string, unknown>) => Response | Promise<Response>
}

export interface RosterMcpHttpHandlerOptions {
  server: McpServerAdapter
  toolPolicies?: Readonly<Record<string, McpToolPolicy>>
  resourcePolicies?: readonly McpResourcePolicy[]
  promptPolicies?: readonly McpPromptPolicy[]
}

const CATALOG_RESULT_KEY: Record<McpFilteredCatalogMethod, 'resources' | 'resourceTemplates' | 'prompts'> = {
  'resources/list': 'resources',
  'resources/templates/list': 'resourceTemplates',
  'prompts/list': 'prompts',
}

type RpcResult = { id?: unknown; result?: Record<string, unknown> }

async function mapRpcResponse(response: Response, transform: (message: RpcResult) => Promise<void>) {
  const contentType = response.headers.get('content-type') ?? ''
  const map = async (json: string) => {
    const payload = JSON.parse(json)
    for (const message of Array.isArray(payload) ? payload : [payload]) {
      if (message?.result) await transform(message)
    }
    return JSON.stringify(payload)
  }
  const text = await response.text()
  let body: string
  if (contentType.includes('text/event-stream')) {
    const lines = text.split(/\r?\n/)
    for (const [index, line] of lines.entries()) {
      if (line.startsWith('data: ')) lines[index] = 'data: ' + await map(line.slice(6))
    }
    body = lines.join('\n')
  } else if (contentType.includes('application/json')) {
    body = await map(text)
  } else {
    throw new Error('Unexpected MCP catalog response format')
  }
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(body, { headers, status: response.status })
}

async function filterCatalogPage(
  initial: Record<string, unknown>, spec: PreparedCatalogListRequest,
  allowed: (item: Record<string, unknown>) => boolean,
  nextPage: (cursor: string) => Promise<Record<string, unknown>>,
) {
  const key = CATALOG_RESULT_KEY[spec.method]
  const visible = []
  const visited = new Set<string>()
  let skipped = 0
  let page = initial
  for (;;) {
    const items = page[key]
    if (!Array.isArray(items)) throw new Error('Invalid catalog page')
    for (const item of items) {
      if (!item || typeof item !== 'object' || !allowed(item)) continue
      if (skipped < spec.offset) {
        skipped++
      } else if (visible.length === MCP_CATALOG_PAGE_SIZE) {
        return { ...initial, [key]: visible, nextCursor: encodeMcpBoundCursor(spec.offset + visible.length, spec.fingerprint) }
      } else {
        visible.push(item)
      }
    }
    const cursor = page.nextCursor
    if (cursor === undefined) return { ...initial, [key]: visible, nextCursor: undefined }
    if (typeof cursor !== 'string' || !cursor || visited.has(cursor)) throw new Error('Invalid engine catalog cursor')
    visited.add(cursor)
    page = await nextPage(cursor)
  }
}

/**
 * Single production `/mcp` HTTP handler factory.
 * Enforces admin principal auth, MCP surface, tool/resource/prompt policies,
 * filtered catalog pagination, and permission-bound cursors for both production
 * (`server/roster-mcp-http.ts`) and isolated resource/template/prompt tests.
 */
export function createRosterMcpHttpHandler(options: RosterMcpHttpHandlerOptions) {
  const {
    server,
    toolPolicies = MCP_TOOL_AUTH_POLICIES,
    resourcePolicies = MCP_RESOURCE_AUTH_POLICIES,
    promptPolicies = MCP_PROMPT_AUTH_POLICIES,
  } = options

  const knownToolList = (server.definitions ?? []).filter(def => def.kind === 'tool').map(def => def.name)
  const knownTools = new Set(knownToolList)

  return defineEventHandler(async event => {
    const headers = event.req.headers
    const started = performance.now()
    let operation: string | undefined
    const finish = (response: Response, code: string) => {
      if (operation) logSemanticOperation('mcp', operation, requestLogContext(event), started, { error: { code } }, response.status)
      return response
    }
    event.res.headers.set('cache-control', 'no-store')

    // Single HTTP-request authentication & surface authorization check (counts once toward API key quota).
    const auth = await requireAdminPrincipal(event, { surface: 'mcp' })
    if (!auth.ok) return auth.response

    const { principal } = auth
    setEventAuthPrincipal(event, principal)
    event.context.mcpToolPolicies = toolPolicies

    const visibleTools = filterVisibleMcpTools(knownToolList, principal, toolPolicies)
    const selected = headers.get('x-mcp-tools')
    let effectiveTools: string[]
    if (selected === null) {
      effectiveTools = [...visibleTools]
      if (knownToolList.length > 0) {
        headers.set('x-mcp-tools', effectiveTools.join(','))
      }
    } else {
      const requested = selected.split(',').map(name => name.trim()).filter(Boolean)
      const requestedSet = new Set(requested)
      effectiveTools = [...visibleTools].filter(name => requestedSet.has(name))
      // Preserve unknown names so the engine returns its normal 400 unknown-tools error,
      // while removing any known tool outside the principal's authorized set.
      const forwardedSelection = requested.filter(name => !knownTools.has(name) || visibleTools.has(name))
      headers.set('x-mcp-tools', forwardedSelection.join(','))
    }

    const hasJsonBody = event.method === 'POST' && (headers.get('content-type') ?? '').toLowerCase().includes('json')
    let body: McpRequest | McpRequest[] | undefined
    let forwardedReq: Request = event.req
    let cursorBindings: Map<string | number, string> | undefined
    let fallbackCursorFp: string | undefined
    let catalogListRequests: Map<number, PreparedCatalogListRequest> | undefined

    if (hasJsonBody) {
      // Inspect the same bounded bytes as the engine, before Zod can strip unknown fields.
      const probe = { req: event.req.clone() }
      assertBodySize(probe, MCP_BODY_LIMIT)
      try { body = await probe.req.json() }
      catch (error) { if (!(error instanceof SyntaxError)) throw error }

      // One place knows the actual initialize body and the static registry; the
      // toolkit's evlog metadata remains the transport/method source of truth.
      applyMcpLogMetadata(event, body, knownTools)
      const request = Array.isArray(body) ? undefined : body
      const tool = request?.method === 'tools/call' ? request.params?.name : undefined
      if (typeof tool === 'string' && isRuntimeLogMcpTool(tool)) {
        event.context._evlogShouldEmit = false
      } else if (typeof tool === 'string') {
        // Match a static registered name; unknown client-supplied names never enter logs.
        operation = knownTools.has(tool) ? `mcp.tool.${tool}` : 'mcp.tool.unknown'
      } else if (Array.isArray(body) && body.some(entry => entry?.method === 'tools/call' && !isRuntimeLogMcpTool(entry?.params?.name ?? ''))) {
        operation = 'mcp.tool.batch'
      }

      if (body !== undefined) {
        const prepared = prepareAuthorizedMcpJsonRpc({
          body,
          principal,
          effectiveToolNames: effectiveTools,
          toolPolicies,
          resourcePolicies,
          promptPolicies,
        })
        if (!prepared.ok) {
          return finish(prepared.response, prepared.errorCode)
        }
        cursorBindings = prepared.fingerprintsById
        fallbackCursorFp = prepared.fallbackFingerprint
        catalogListRequests = prepared.catalogListRequests
        if (prepared.bodyRewritten) {
          const nextHeaders = new Headers(event.req.headers)
          nextHeaders.delete('content-length')
          forwardedReq = new Request(event.req.url, {
            method: event.req.method,
            headers: nextHeaders,
            body: JSON.stringify(prepared.rewrittenBody),
          })
        }
      }

      for (const entry of Array.isArray(body) ? body : [body]) {
        const invalid = validateRosterMcpRequest(entry, true, event)
        if (invalid) return finish(invalid, invalid.status === 401 ? 'unauthorized' : 'invalid_request')
      }

      const invalidPolicy = runtimeLogPolicyRpcError(body)
      if (invalidPolicy) return invalidPolicy
    }

    event.context.mcpAttemptedOperation = operation

    // Send the original envelope once so the engine retains its batch, notification and protocol semantics.
    let response = await server.fetch(forwardedReq, event.context)
    if (response.ok && response.body && catalogListRequests?.size) {
      const entries = Array.isArray(body) ? body : [body]
      const requests = catalogListRequests
      try {
        response = await mapRpcResponse(response, async message => {
          const result = message.result!
          const index = entries.findIndex(entry => entry?.id === message.id)
          const spec = requests.get(index)
          if (!spec) return
          const entry = entries[index]!
          message.result = await filterCatalogPage(result, spec, item => {
            if (spec.method === 'prompts/list') return authorizeMcpPromptName(principal, item.name, promptPolicies).ok
            const uri = spec.method === 'resources/list' ? item.uri : item.uriTemplate
            return authorizeMcpResourceUri(principal, uri, resourcePolicies).ok
          }, async cursor => {
            const headers = new Headers(event.req.headers)
            headers.delete('content-length')
            const page = await server.fetch(new Request(event.req.url, {
              method: 'POST', headers, body: JSON.stringify({ ...entry, params: { ...entry.params, cursor } }),
            }), event.context)
            if (!page.ok) throw new Error('MCP catalog continuation failed')
            let next: Record<string, unknown> | undefined
            await mapRpcResponse(page, async reply => { next = reply.result })
            if (!next) throw new Error('Missing MCP catalog continuation')
            return next
          })
        })
      } catch {
        return mcpJsonRpcErrorResponse(500, null, -32603, 'Cannot read MCP catalog')
      }
    }
    if (cursorBindings && (cursorBindings.size > 0 || fallbackCursorFp)) {
      return rewriteMcpResponseCursors(response, cursorBindings, fallbackCursorFp)
    }
    return response
  })
}
