import { createMcpHandler, type McpTool } from '@nuxtjs/mcp-toolkit/server'
import { defineEventHandler } from 'h3'
import { isMcpWriteTool } from '../../server/mcp-access-policy'
import { readMcpToken, resolveMcpAuth } from '../../layers/core/server/utils/mcp-auth'
import { AUTH_API_KEY_PRESETS } from '../../layers/core/server/utils/auth-contract'
import { setEventAuthPrincipal } from '../../layers/core/server/utils/auth-principal'

/** Mount the selected business tools on an isolated H3 router for transport tests. */
export function fixtureMcpEndpoint(tools: McpTool[], token: string) {
  const server = { name: 'isolated-business-tools', version: '1' }
  const authenticated = createMcpHandler({ ...server, tools })
  const anonymous = createMcpHandler({ ...server, tools: tools.filter(tool => !isMcpWriteTool(tool.name!)) })
  return defineEventHandler(event => {
    const given = readMcpToken({ authorization: event.req.headers.get('authorization') ?? undefined })
    const auth = resolveMcpAuth({ given, configured: token })
    event.context.mcpAuth = auth
    if (auth.writeAuthorized) {
      setEventAuthPrincipal(event, {
        type: 'admin',
        id: 'fixture-admin-u1',
        name: 'Fixture Admin',
        email: 'fixture-admin@example.com',
        via: 'api_key',
        keyId: 'fixture-admin-k1',
        permissions: AUTH_API_KEY_PRESETS.mcp_ingestion.permissions,
      })
    }
    return (auth.writeAuthorized ? authenticated : anonymous)(event)
  })
}
