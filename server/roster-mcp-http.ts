import { assertBodySize, defineHandler } from 'nitro/h3'
import { mcp } from 'nitro-mcp-toolkit/servers'
import { validateRosterMcpRequest } from '../layers/sme-roster/server/modules/sme-roster/mcp'
import { runtimeLogPolicyRpcError } from '../layers/core/server/utils/logging-mcp'
import { requestLogContext } from '../layers/core/lib/logging'
import { applyMcpLogMetadata } from '../layers/core/server/utils/mcp-log-context'
import { isRuntimeLogMcpTool } from '../layers/core/server/utils/define-application-mcp-tool'
import { logSemanticOperation } from '../layers/core/server/utils/semantic-operation-log'
import { requireAdminPrincipal, setEventAuthPrincipal } from '../layers/core/server/utils/auth-principal'
import {
  filterVisibleMcpTools,
  prepareAuthorizedMcpJsonRpc,
  rewriteMcpResponseCursors,
} from './mcp-access-policy'

const knownToolList = mcp.definitions.filter(def => def.kind === 'tool').map(def => def.name)
const knownTools = new Set(knownToolList)
const MCP_BODY_LIMIT = 4 * 1024 * 1024
type McpRequest = { method?: string; params?: { name?: string; arguments?: unknown; cursor?: unknown; uri?: unknown } }

export default defineHandler(async event => {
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

  const visibleTools = filterVisibleMcpTools(knownToolList, principal)
  const selected = headers.get('x-mcp-tools')
  let effectiveTools: string[]
  if (selected === null) {
    effectiveTools = [...visibleTools]
    headers.set('x-mcp-tools', effectiveTools.join(','))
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
      })
      if (!prepared.ok) {
        return finish(prepared.response, prepared.errorCode)
      }
      cursorBindings = prepared.fingerprintsById
      fallbackCursorFp = prepared.fallbackFingerprint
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
  const response = await mcp.fetch(forwardedReq, event.context)
  if (cursorBindings && (cursorBindings.size > 0 || fallbackCursorFp)) {
    return rewriteMcpResponseCursors(response, cursorBindings, fallbackCursorFp)
  }
  return response
})
