import { createError } from 'h3'
import {
  defineMcpObserver, defineMcpTool, toolResult,
  type McpEvent, type McpTool, type McpToolDefinition, type McpToolDefinitionWithoutInput,
  type StandardTypedV1,
} from '@nuxtjs/mcp-toolkit/server'
import { requestLogContext } from '../../lib/logging'
import { mcpToolLogModule } from '../../lib/logging/module'
import { getEventAuthPrincipal } from './auth-principal'
import { authorizeMcpToolCall } from './mcp-authorization'
import { logSemanticOperation, semanticErrorCode } from './semantic-operation-log'

const runtimeLogTools = new Set(['list_runtime_logs', 'get_runtime_log', 'get_runtime_log_policy', 'set_runtime_log_policy', 'clear_runtime_logs'])

export function isRuntimeLogMcpTool(name: string): boolean {
  return runtimeLogTools.has(name)
}

// The engine can return an SSE response before it invokes a tool. A request ends
// after its stream closes, so validation failures and completed calls are counted once.
export const mcpValidationObserver = defineMcpObserver({
  name: 'application-tool-validation',
  request({ event, startedAt }) {
    const operation = event.context.mcpAttemptedOperation
    if (typeof operation !== 'string') return
    return {
      end({ status, error }) {
        if (event.context.mcpToolInvoked || event.req.signal.aborted) return
        logSemanticOperation('mcp', operation, requestLogContext(event), startedAt,
          error ?? { error: { code: 'invalid_request' } }, status, error !== undefined)
      },
    }
  },
})

async function invoke<Result>(name: string, args: unknown, event: McpEvent, run: () => Result | Promise<Result>) {
  const started = performance.now()
  event.context.mcpToolInvoked = true
  function record(value: unknown, thrown = false) {
    if (!isRuntimeLogMcpTool(name)) {
      const context = { ...requestLogContext(event), module: mcpToolLogModule(name) }
      logSemanticOperation('mcp', `mcp.tool.${name}`, context, started, value, undefined, thrown)
    }
  }

  // Execution-time authorization re-check against the unified principal attached by transport.
  const principal = getEventAuthPrincipal(event as { context?: Record<string, unknown> })
  const authz = authorizeMcpToolCall(principal ?? { type: 'anonymous' }, name, args)
  if (!authz.ok) {
    const error = createError({
      statusCode: authz.status,
      statusMessage: authz.code,
      message: authz.message,
      data: { code: authz.code },
    })
    record(error, true)
    throw error
  }

  try {
    const result = await run()
    record(result)
    return result
  } catch (error) {
    record(error, true)
    const code = semanticErrorCode(error)
    const status = error && typeof error === 'object'
      ? ('statusCode' in error ? error.statusCode : 'status' in error ? error.status : undefined)
      : undefined
    const domainError = code || (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599)
    if (domainError && code !== 'invalid_request' && code !== 'alias_input_invalid') throw error

    // The engine also validates output schemas. Mark the sanitized error as a protocol result.
    return toolResult({
      isError: true,
      content: [{ type: 'text', text: JSON.stringify({ error: { code: code ?? 'internal_error', message: code ? 'Invalid operation request' : 'Operation failed' } }) }],
    })
  }
}

function hasInput<Input extends StandardTypedV1, Output extends StandardTypedV1 | undefined>(
  definition: McpToolDefinition<Input, Output> | McpToolDefinitionWithoutInput<Output>,
): definition is McpToolDefinition<Input, Output> {
  return definition.inputSchema !== undefined
}

export function defineApplicationMcpTool<Output extends StandardTypedV1 | undefined = undefined>(
  definition: McpToolDefinitionWithoutInput<Output> & { name: string },
): McpTool
export function defineApplicationMcpTool<Input extends StandardTypedV1, Output extends StandardTypedV1 | undefined = undefined>(
  definition: McpToolDefinition<Input, Output> & { name: string },
): McpTool
export function defineApplicationMcpTool<Input extends StandardTypedV1, Output extends StandardTypedV1 | undefined>(
  definition: (McpToolDefinition<Input, Output> | McpToolDefinitionWithoutInput<Output>) & { name: string },
): McpTool {
  const { name } = definition
  if (hasInput(definition)) {
    return defineMcpTool<Input, Output>({ ...definition, handler: (args, event) => invoke(name, args, event, () => definition.handler(args, event)) })
  }
  return defineMcpTool<Output>({ ...definition, handler: event => invoke(name, undefined, event, () => definition.handler(event)) })
}
