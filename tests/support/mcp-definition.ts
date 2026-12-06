import type { McpTool, ToolAnnotations } from '@nuxtjs/mcp-toolkit/server'
import type { ZodObject } from 'zod'
import { FULL_ADMIN_SESSION_PERMISSIONS, type AdminPrincipal } from '../../layers/core/server/utils/auth-contract'

type ToolDefinition = {
  name: string
  annotations?: ToolAnnotations
  inputSchema: ZodObject
  outputSchema?: ZodObject
  handler: (input: unknown, event?: unknown) => unknown
}

export const TEST_MCP_ADMIN_PRINCIPAL: AdminPrincipal = {
  type: 'admin',
  id: 'fixture-admin-u1',
  name: 'Fixture Admin',
  email: 'fixture-admin@example.com',
  via: 'api_key',
  keyId: 'fixture-admin-k1',
  permissions: { ...FULL_ADMIN_SESSION_PERMISSIONS },
}

/** Direct domain tests capture the raw callback before framework registration. */
export function defineApplicationMcpTool(definition: ToolDefinition) {
  return {
    ...definition,
    handler: (
      input: unknown,
      event: unknown = {
        req: new Request('http://localhost/mcp'),
        context: { mcp: {}, authPrincipal: TEST_MCP_ADMIN_PRINCIPAL },
      },
    ) => {
      if (event && typeof event === 'object') {
        const record = event as { context?: Record<string, unknown> }
        if (!record.context) record.context = {}
        if (!('authPrincipal' in record.context)) {
          record.context.authPrincipal = TEST_MCP_ADMIN_PRINCIPAL
        }
      }
      return definition.handler(input, event)
    },
  }
}

export function capturedTool(tool: McpTool): ReturnType<typeof defineApplicationMcpTool> {
  if (!('handler' in tool)) throw new Error('This test requires a captured tool definition')
  return tool as unknown as ReturnType<typeof defineApplicationMcpTool>
}
