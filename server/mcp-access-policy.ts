/**
 * Unified MCP tool, resource, prompt, and pagination-cursor authorization policy.
 * Re-exported at root `server/` for transport entry and tests.
 */
export {
  MCP_PAGINATED_LIST_METHODS,
  MCP_REGISTERED_TOOLS,
  MCP_TOOL_AUTH_POLICIES,
  authorizeMcpPromptName,
  authorizeMcpResourceUri,
  authorizeMcpToolCall,
  computeMcpCursorFingerprint,
  decodeMcpBoundCursor,
  encodeMcpBoundCursor,
  filterVisibleMcpTools,
  isMcpToolRegistered,
  isMcpToolVisibleToPrincipal,
  mcpJsonRpcErrorResponse,
  mcpStructuredActor,
  mcpTextActor,
  prepareAuthorizedMcpJsonRpc,
  requireMcpEventPrincipal,
  rewriteMcpResponseCursors,
  type McpPromptPolicy,
  type McpRegisteredToolName,
  type McpResourcePolicy,
  type McpToolPolicy,
  type PrepareMcpJsonRpcInput,
  type PrepareMcpJsonRpcResult,
} from '../layers/core/server/utils/mcp-authorization'
