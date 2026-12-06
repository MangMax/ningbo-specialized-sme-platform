import type { AuthPrincipal } from '../layers/core/server/utils/auth-contract'
import type { AuthorizationResult } from '../layers/core/server/utils/auth-principal'
import {
  CORE_MCP_TOOL_AUTH_POLICIES,
  MCP_CATALOG_PAGE_SIZE,
  MCP_FILTERED_CATALOG_METHODS,
  MCP_PAGINATED_LIST_METHODS,
  authorizeMcpPromptName,
  authorizeMcpResourceUri,
  authorizeMcpToolCall as authorizeMcpToolCallWithPolicies,
  computeMcpCursorFingerprint,
  decodeMcpBoundCursor,
  encodeMcpBoundCursor,
  filterVisibleMcpTools as filterVisibleMcpToolsWithPolicies,
  isMcpToolVisibleToPrincipal as isMcpToolVisibleWithPolicies,
  mcpJsonRpcErrorResponse,
  mcpStructuredActor,
  mcpTextActor,
  prepareAuthorizedMcpJsonRpc as prepareAuthorizedMcpJsonRpcWithPolicies,
  requireMcpEventPrincipal,
  rewriteMcpResponseCursors,
  type McpFilteredCatalogMethod,
  type McpPromptPolicy,
  type McpResourcePolicy,
  type McpToolPolicy,
  type PrepareMcpJsonRpcInput,
  type PrepareMcpJsonRpcResult,
  type PreparedCatalogListRequest,
} from '../layers/core/server/utils/mcp-authorization'
import { SME_ROSTER_MCP_TOOL_AUTH_POLICIES } from '../layers/sme-roster/server/modules/sme-roster/mcp-auth-policies'

/**
 * Root composition of all registered MCP tool, resource, and prompt authorization policies
 * across layers (core + sme-roster). Core never hardcodes business-module tools.
 */
export const MCP_TOOL_AUTH_POLICIES = {
  ...CORE_MCP_TOOL_AUTH_POLICIES,
  ...SME_ROSTER_MCP_TOOL_AUTH_POLICIES,
} as const satisfies Record<string, McpToolPolicy>

export type McpRegisteredToolName = keyof typeof MCP_TOOL_AUTH_POLICIES

export const MCP_REGISTERED_TOOLS = Object.keys(MCP_TOOL_AUTH_POLICIES) as McpRegisteredToolName[]

/**
 * Production currently registers 0 MCP Resources / ResourceTemplates / Prompts.
 * Any future module resources/prompts must declare explicit policies here;
 * unregistered URIs/names fail closed (403 forbidden).
 */
export const MCP_RESOURCE_AUTH_POLICIES: readonly McpResourcePolicy[] = []
export const MCP_PROMPT_AUTH_POLICIES: readonly McpPromptPolicy[] = []

export function isMcpToolRegistered(name: string): name is McpRegisteredToolName {
  return Object.prototype.hasOwnProperty.call(MCP_TOOL_AUTH_POLICIES, name)
}

export function isMcpToolVisibleToPrincipal(
  name: string,
  principal: AuthPrincipal,
  toolPolicies: Readonly<Record<string, McpToolPolicy>> = MCP_TOOL_AUTH_POLICIES,
): boolean {
  return isMcpToolVisibleWithPolicies(name, principal, toolPolicies)
}

export function filterVisibleMcpTools(
  knownTools: Iterable<string>,
  principal: AuthPrincipal,
  toolPolicies: Readonly<Record<string, McpToolPolicy>> = MCP_TOOL_AUTH_POLICIES,
): Set<string> {
  return filterVisibleMcpToolsWithPolicies(knownTools, principal, toolPolicies)
}

export function authorizeMcpToolCall(
  principal: AuthPrincipal,
  toolName: unknown,
  args: unknown,
  toolPolicies: Readonly<Record<string, McpToolPolicy>> = MCP_TOOL_AUTH_POLICIES,
): AuthorizationResult {
  return authorizeMcpToolCallWithPolicies(principal, toolName, args, toolPolicies)
}

export function prepareAuthorizedMcpJsonRpc(
  input: PrepareMcpJsonRpcInput,
): PrepareMcpJsonRpcResult {
  return prepareAuthorizedMcpJsonRpcWithPolicies({
    ...input,
    toolPolicies: input.toolPolicies ?? MCP_TOOL_AUTH_POLICIES,
    resourcePolicies: input.resourcePolicies ?? MCP_RESOURCE_AUTH_POLICIES,
    promptPolicies: input.promptPolicies ?? MCP_PROMPT_AUTH_POLICIES,
  })
}

export {
  MCP_CATALOG_PAGE_SIZE,
  MCP_FILTERED_CATALOG_METHODS,
  MCP_PAGINATED_LIST_METHODS,
  authorizeMcpPromptName,
  authorizeMcpResourceUri,
  computeMcpCursorFingerprint,
  decodeMcpBoundCursor,
  encodeMcpBoundCursor,
  mcpJsonRpcErrorResponse,
  mcpStructuredActor,
  mcpTextActor,
  requireMcpEventPrincipal,
  rewriteMcpResponseCursors,
  type McpFilteredCatalogMethod,
  type McpPromptPolicy,
  type McpResourcePolicy,
  type McpToolPolicy,
  type PrepareMcpJsonRpcInput,
  type PrepareMcpJsonRpcResult,
  type PreparedCatalogListRequest,
}
