import { assertBodySize, defineHandler } from 'nitro/h3'
import { useRuntimeConfig } from 'nitro/runtime-config'
import { mcp } from 'nitro-mcp-toolkit/servers'
import { validateRosterMcpRequest } from '../layers/sme-roster/server/modules/sme-roster/mcp'
import { runtimeLogPolicyRpcError } from '../layers/core/server/utils/logging-mcp'
import { requestLogContext } from '../layers/core/lib/logging'
import { applyMcpLogMetadata } from '../layers/core/server/utils/mcp-log-context'
import { isRuntimeLogMcpTool } from '../layers/core/server/utils/define-application-mcp-tool'
import { logSemanticOperation } from '../layers/core/server/utils/semantic-operation-log'
import { MCP_WRITE_TOOLS, isMcpWriteTool, writeToolCallIn, type McpWriteTool } from './mcp-access-policy'
import { readMcpToken, resolveMcpAuth, unauthorizedMessage, type McpAuthReason } from '../layers/core/server/utils/mcp-auth'

const knownTools = new Set(mcp.definitions.filter(def => def.kind === 'tool').map(def => def.name))
const publicTools = new Set([...knownTools].filter(name => !isMcpWriteTool(name)))
const MCP_BODY_LIMIT = 4 * 1024 * 1024
type McpRequest = { method?: string; params?: { name?: string } }

export default defineHandler(async event => {
  const headers = event.req.headers
  const started = performance.now()
  let operation: string | undefined
  const finish = (response: Response, code: string) => {
    if (operation) logSemanticOperation('mcp', operation, requestLogContext(event), started, { error: { code } }, response.status)
    return response
  }
  event.res.headers.set('cache-control', 'no-store')
  const auth = resolveMcpAuth({
    given: readMcpToken({
      authorization: headers.get('authorization') ?? undefined,
      'x-mcp-token': headers.get('x-mcp-token') ?? undefined,
    }),
    configured: useRuntimeConfig().mcpToken,
  })
  event.context.mcpAuth = auth

  const selected = headers.get('x-mcp-tools')
  if (!auth.writeAuthorized) {
    const allowed = selected === null ? publicTools : selected.split(',').map(name => name.trim()).filter(name => publicTools.has(name))
    headers.set('x-mcp-tools', [...allowed].join(','))
  }

  const hasJsonBody = event.method === 'POST' && (headers.get('content-type') ?? '').toLowerCase().includes('json')
  let body: McpRequest | McpRequest[] | undefined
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
    for (const entry of Array.isArray(body) ? body : [body]) {
      const invalid = validateRosterMcpRequest(entry, auth.writeAuthorized, event)
      if (invalid) return finish(invalid, invalid.status === 401 ? 'unauthorized' : 'invalid_request')
    }
  }
  if (!auth.writeAuthorized) {
    const called = writeToolCallIn(body)
    if (called) return finish(unauthorizedResponse(called, auth.reason), 'unauthorized')
  }
  if (hasJsonBody) {
    const invalidPolicy = runtimeLogPolicyRpcError(body)
    if (invalidPolicy) return invalidPolicy
  }
  event.context.mcpAttemptedOperation = operation
  return mcp.fetch(event.req, event.context)
})

function unauthorizedResponse(tool: McpWriteTool, reason: McpAuthReason): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      error: {
        // 服务端自定义错误段(-32000 起)。MCP 没有为「写入未鉴权」保留标准码,
        // 真正要紧的是 HTTP 401 与下面这句话。
        code: -32001,
        message: unauthorizedMessage(tool, reason),
        data: { tool, reason, writeTools: MCP_WRITE_TOOLS },
      },
      id: null,
    }),
    {
      status: 401,
      headers: {
        'content-type': 'application/json',
        'www-authenticate': 'Bearer realm="mcp-write"',
        'cache-control': 'no-store',
      },
    },
  )
}
