import { createHash, timingSafeEqual } from 'node:crypto'
import { createError } from 'h3'
import {
  formatStructuredAuditActor,
  formatTextAuditActor,
  type AdminPrincipal,
  type AuthPermissionMap,
  type AuthPrincipal,
} from './auth-contract'
import {
  authorizePrincipal,
  getEventAuthPrincipal,
  type AuthorizationRequirement,
  type AuthorizationResult,
  type PermissionToken,
} from './auth-principal'

export type McpToolPolicy =
  | { kind: 'static'; requirement: AuthorizationRequirement }
  | {
    kind: 'branched'
    catalogAnyOf: readonly AuthorizationRequirement[]
    resolve: (args: unknown) => AuthorizationRequirement | null
  }

function mcpPerm(permission: PermissionToken): McpToolPolicy {
  return { kind: 'static', requirement: { surface: 'mcp', permission } }
}

function mcpSessionOnly(): McpToolPolicy {
  return { kind: 'static', requirement: { surface: 'mcp', requireSession: true } }
}

/**
 * Exhaustive authorization matrix for all 78 registered MCP tools (ADR 2026-12-06 §2.2).
 * Unknown tool names fail closed (403 forbidden).
 */
export const MCP_TOOL_AUTH_POLICIES = {
  // core (18)
  clear_runtime_logs: mcpSessionOnly(),
  set_runtime_log_policy: mcpSessionOnly(),
  get_runtime_log: mcpPerm('logs:read'),
  get_runtime_log_policy: mcpPerm('logs:read'),
  list_runtime_logs: mcpPerm('logs:read'),
  get_file: mcpPerm('files:read'),
  get_file_maintenance: mcpPerm('files:read'),
  get_file_physical_intent: mcpPerm('files:read'),
  get_ocr_result: mcpPerm('files:read'),
  list_files: mcpPerm('files:read'),
  list_page_images: mcpPerm('files:read'),
  delete_ocr_result: mcpPerm('files:write'),
  quarantine_file: mcpPerm('files:write'),
  recover_file: mcpPerm('files:write'),
  remove_file: mcpPerm('files:write'),
  restore_file: mcpPerm('files:write'),
  save_ocr_result: mcpPerm('files:write'),
  update_file: mcpPerm('files:write'),

  // sme-roster: files (2)
  list_file_parts: mcpPerm('files:read'),
  set_file_category: mcpPerm('files:write'),

  // sme-roster: jobs (5, including parameter-branched difference_snapshot)
  get_platform_batch: mcpPerm('jobs:read'),
  get_platform_batch_item: mcpPerm('jobs:read'),
  retry_platform_batch: mcpPerm('jobs:write'),
  submit_platform_batch: mcpPerm('jobs:write'),
  difference_snapshot: {
    kind: 'branched',
    catalogAnyOf: [
      { surface: 'mcp', permission: 'jobs:read' },
      { surface: 'mcp', permission: 'jobs:write' },
    ],
    resolve(args: unknown): AuthorizationRequirement | null {
      const action = args && typeof args === 'object' && !Array.isArray(args)
        ? (args as { action?: unknown }).action
        : undefined
      if (action === 'read') return { surface: 'mcp', permission: 'jobs:read' }
      if (action === 'create' || action === 'retry') return { surface: 'mcp', permission: 'jobs:write' }
      return null
    },
  },

  // sme-roster: business:write (18)
  commit_enterprise_fact: mcpPerm('business:write'),
  commit_event_corrections: mcpPerm('business:write'),
  commit_file_parse_result: mcpPerm('business:write'),
  commit_qualification_decision: mcpPerm('business:write'),
  commit_roster_evidence_corrections: mcpPerm('business:write'),
  commit_title_cycle_disposition: mcpPerm('business:write'),
  maintain_enterprise_alias: mcpPerm('business:write'),
  patch_enterprise_profile: mcpPerm('business:write'),
  preflight_enterprise_fact: mcpPerm('business:write'),
  preflight_event_corrections: mcpPerm('business:write'),
  preflight_file_parse_result: mcpPerm('business:write'),
  preflight_qualification_decision: mcpPerm('business:write'),
  preflight_roster_batch: mcpPerm('business:write'),
  preflight_roster_evidence_corrections: mcpPerm('business:write'),
  preflight_title_cycle_disposition: mcpPerm('business:write'),
  save_difference_decision: mcpPerm('business:write'),
  save_parse_result: mcpPerm('business:write'),
  save_roster_batch: mcpPerm('business:write'),

  // sme-roster: business:read (35)
  get_current_difference_decision: mcpPerm('business:read'),
  get_current_title_cycle_dispositions: mcpPerm('business:read'),
  get_difference_decision: mcpPerm('business:read'),
  get_enterprise_alias: mcpPerm('business:read'),
  get_enterprise_alias_history: mcpPerm('business:read'),
  get_enterprise_detail: mcpPerm('business:read'),
  get_enterprise_facts: mcpPerm('business:read'),
  get_enterprise_profile: mcpPerm('business:read'),
  get_enterprise_profile_history: mcpPerm('business:read'),
  get_event_correction_audit: mcpPerm('business:read'),
  get_file_parse_history: mcpPerm('business:read'),
  get_file_parse_result: mcpPerm('business:read'),
  get_official_event: mcpPerm('business:read'),
  get_platform_business_process: mcpPerm('business:read'),
  get_platform_capabilities: mcpPerm('business:read'),
  get_platform_declaration: mcpPerm('business:read'),
  get_platform_recognized_record: mcpPerm('business:read'),
  get_roster_evidence: mcpPerm('business:read'),
  get_roster_evidence_audit: mcpPerm('business:read'),
  get_roster_evidence_correction_batch: mcpPerm('business:read'),
  get_roster_import_receipt: mcpPerm('business:read'),
  list_current_qualified_enterprises: mcpPerm('business:read'),
  list_difference_decision_history: mcpPerm('business:read'),
  list_differences: mcpPerm('business:read'),
  list_enterprise_aliases: mcpPerm('business:read'),
  list_enterprises: mcpPerm('business:read'),
  list_platform_business_processes: mcpPerm('business:read'),
  list_platform_declarations: mcpPerm('business:read'),
  list_platform_queries: mcpPerm('business:read'),
  list_platform_recognized_directory: mcpPerm('business:read'),
  list_roster_import_items: mcpPerm('business:read'),
  list_roster_import_receipts: mcpPerm('business:read'),
  list_title_cycle_disposition_history: mcpPerm('business:read'),
  query_platform: mcpPerm('business:read'),
  query_records: mcpPerm('business:read'),
} as const satisfies Record<string, McpToolPolicy>

export type McpRegisteredToolName = keyof typeof MCP_TOOL_AUTH_POLICIES

export const MCP_REGISTERED_TOOLS = Object.keys(MCP_TOOL_AUTH_POLICIES) as McpRegisteredToolName[]

export function isMcpToolRegistered(name: string): name is McpRegisteredToolName {
  return Object.prototype.hasOwnProperty.call(MCP_TOOL_AUTH_POLICIES, name)
}

export function isMcpToolVisibleToPrincipal(
  name: string,
  principal: AuthPrincipal,
  extraPolicies?: Readonly<Record<string, McpToolPolicy>>,
): boolean {
  const policy = extraPolicies && Object.prototype.hasOwnProperty.call(extraPolicies, name)
    ? extraPolicies[name]
    : isMcpToolRegistered(name) ? MCP_TOOL_AUTH_POLICIES[name] : undefined
  if (!policy) return false
  if (policy.kind === 'static') {
    return authorizePrincipal(principal, policy.requirement).ok
  }
  return policy.catalogAnyOf.some(req => authorizePrincipal(principal, req).ok)
}

export function filterVisibleMcpTools(
  knownTools: Iterable<string>,
  principal: AuthPrincipal,
  extraPolicies?: Readonly<Record<string, McpToolPolicy>>,
): Set<string> {
  const visible = new Set<string>()
  for (const name of knownTools) {
    if (isMcpToolVisibleToPrincipal(name, principal, extraPolicies)) {
      visible.add(name)
    }
  }
  return visible
}

export function authorizeMcpToolCall(
  principal: AuthPrincipal,
  toolName: unknown,
  args: unknown,
  extraPolicies?: Readonly<Record<string, McpToolPolicy>>,
): AuthorizationResult {
  const surfaceCheck = authorizePrincipal(principal, { surface: 'mcp' })
  if (!surfaceCheck.ok) return surfaceCheck
  if (typeof toolName !== 'string' || !toolName) {
    return { ok: false, status: 403, code: 'forbidden', message: 'MCP tool is not authorized' }
  }
  const policy = extraPolicies && Object.prototype.hasOwnProperty.call(extraPolicies, toolName)
    ? extraPolicies[toolName]
    : isMcpToolRegistered(toolName) ? MCP_TOOL_AUTH_POLICIES[toolName] : undefined
  if (!policy) {
    return { ok: false, status: 403, code: 'forbidden', message: `MCP tool "${toolName}" is not authorized` }
  }
  if (policy.kind === 'static') {
    return authorizePrincipal(principal, policy.requirement)
  }
  const resolved = policy.resolve(args)
  if (resolved) {
    return authorizePrincipal(principal, resolved)
  }
  // If action is missing/unrecognized, require at least one valid branch permission so
  // unauthorized callers get 403 while authorized callers receive normal schema validation.
  if (policy.catalogAnyOf.some(req => authorizePrincipal(principal, req).ok)) {
    return { ok: true, principal: surfaceCheck.principal }
  }
  return { ok: false, status: 403, code: 'forbidden', message: `API key lacks required permission for "${toolName}"` }
}

export interface McpResourcePolicy {
  match: (uri: string) => boolean
  requirement: AuthorizationRequirement
}

export interface McpPromptPolicy {
  name: string
  requirement: AuthorizationRequirement
}

export function authorizeMcpResourceUri(
  principal: AuthPrincipal,
  uri: unknown,
  policies?: readonly McpResourcePolicy[],
): AuthorizationResult {
  const surfaceCheck = authorizePrincipal(principal, { surface: 'mcp' })
  if (!surfaceCheck.ok) return surfaceCheck
  if (!policies?.length) {
    return { ok: true, principal: surfaceCheck.principal }
  }
  if (typeof uri !== 'string' || !uri) {
    return { ok: true, principal: surfaceCheck.principal }
  }
  const matched = policies.find(policy => policy.match(uri))
  if (!matched) {
    return { ok: false, status: 403, code: 'forbidden', message: 'Resource URI is not authorized' }
  }
  return authorizePrincipal(principal, { surface: 'mcp', ...matched.requirement })
}

export function authorizeMcpPromptName(
  principal: AuthPrincipal,
  name: unknown,
  policies?: readonly McpPromptPolicy[],
): AuthorizationResult {
  const surfaceCheck = authorizePrincipal(principal, { surface: 'mcp' })
  if (!surfaceCheck.ok) return surfaceCheck
  if (!policies?.length) {
    return { ok: true, principal: surfaceCheck.principal }
  }
  if (typeof name !== 'string' || !name) {
    return { ok: true, principal: surfaceCheck.principal }
  }
  const matched = policies.find(policy => policy.name === name)
  if (!matched) {
    return { ok: false, status: 403, code: 'forbidden', message: 'Prompt is not authorized' }
  }
  return authorizePrincipal(principal, { surface: 'mcp', ...matched.requirement })
}

export const MCP_PAGINATED_LIST_METHODS = new Set([
  'tools/list',
  'resources/list',
  'resources/templates/list',
  'prompts/list',
])

function canonicalPermissionsEntries(permissions: AuthPermissionMap): [string, string[]][] {
  return Object.entries(permissions)
    .map(([resource, actions]) => [resource, [...new Set(actions)].sort()] as [string, string[]])
    .sort(([a], [b]) => a.localeCompare(b))
}

export function computeMcpCursorFingerprint(
  method: string,
  principal: AdminPrincipal,
  scopeItems?: readonly string[],
): string {
  const payload = {
    method,
    via: principal.via,
    permissions: canonicalPermissionsEntries(principal.permissions),
    ...(scopeItems ? { items: scopeItems } : {}),
  }
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16)
}

export function encodeMcpBoundCursor(offset: number | string, fingerprint: string): string {
  return `v1.${offset}.${fingerprint}`
}

const BOUND_CURSOR_RE = /^v1\.(\d+)\.([a-f0-9]{16})$/

export function decodeMcpBoundCursor(
  cursor: unknown,
  expectedFingerprint: string,
): { ok: true; offset: string } | { ok: false; message: string } {
  if (typeof cursor !== 'string') {
    return { ok: false, message: 'Invalid pagination cursor; restart from the first page' }
  }
  const match = BOUND_CURSOR_RE.exec(cursor)
  if (!match) {
    return { ok: false, message: 'Invalid or expired pagination cursor; restart from the first page' }
  }
  const offset = match[1]!
  const fingerprint = match[2]!
  const numeric = Number(offset)
  if (!Number.isSafeInteger(numeric) || numeric < 0) {
    return { ok: false, message: 'Invalid pagination cursor; restart from the first page' }
  }
  const actualBuf = Buffer.from(fingerprint, 'utf8')
  const expectedBuf = Buffer.from(expectedFingerprint, 'utf8')
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, message: 'Pagination cursor does not match current permissions; restart from the first page' }
  }
  return { ok: true, offset }
}

function wrapNextCursorInMessage(
  message: unknown,
  fingerprintsById: Map<string | number, string>,
  fallbackFingerprint?: string,
): boolean {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return false
  const record = message as { id?: unknown; result?: unknown }
  if (!record.result || typeof record.result !== 'object' || Array.isArray(record.result)) return false
  const result = record.result as { nextCursor?: unknown }
  if (typeof result.nextCursor !== 'string' || !/^\d+$/.test(result.nextCursor)) return false
  const id = typeof record.id === 'string' || typeof record.id === 'number' ? record.id : undefined
  const fp = (id !== undefined ? fingerprintsById.get(id) : undefined) ?? fallbackFingerprint
  if (!fp) return false
  result.nextCursor = encodeMcpBoundCursor(result.nextCursor, fp)
  return true
}

export async function rewriteMcpResponseCursors(
  response: Response,
  fingerprintsById: Map<string | number, string>,
  fallbackFingerprint?: string,
): Promise<Response> {
  if (fingerprintsById.size === 0 && !fallbackFingerprint) return response
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
  if (!contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    return response
  }

  const text = await response.text()
  let rewritten = text
  if (contentType.includes('application/json')) {
    try {
      const parsed = JSON.parse(text)
      let changed = false
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (wrapNextCursorInMessage(item, fingerprintsById, fallbackFingerprint)) changed = true
        }
      } else if (wrapNextCursorInMessage(parsed, fingerprintsById, fallbackFingerprint)) {
        changed = true
      }
      if (changed) rewritten = JSON.stringify(parsed)
    } catch {
      // Leave non-JSON payloads untouched.
    }
  } else {
    const lines = text.split(/\r?\n/)
    let changed = false
    const outLines = lines.map(line => {
      if (!line.startsWith('data: ')) return line
      const payload = line.slice(6)
      try {
        const parsed = JSON.parse(payload)
        if (Array.isArray(parsed)) {
          let lineChanged = false
          for (const item of parsed) {
            if (wrapNextCursorInMessage(item, fingerprintsById, fallbackFingerprint)) lineChanged = true
          }
          if (lineChanged) {
            changed = true
            return `data: ${JSON.stringify(parsed)}`
          }
        } else if (wrapNextCursorInMessage(parsed, fingerprintsById, fallbackFingerprint)) {
          changed = true
          return `data: ${JSON.stringify(parsed)}`
        }
      } catch {
        // Leave non-JSON SSE data untouched.
      }
      return line
    })
    if (changed) rewritten = outLines.join('\n')
  }

  const headers = new Headers(response.headers)
  headers.delete('content-length')
  return new Response(rewritten, { status: response.status, statusText: response.statusText, headers })
}

export function mcpJsonRpcErrorResponse(
  status: number,
  id: unknown,
  code: number,
  message: string,
  data?: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Response {
  const safeId = typeof id === 'string' || typeof id === 'number' ? id : null
  return new Response(
    JSON.stringify({
      jsonrpc: '2.0',
      id: safeId,
      error: {
        code,
        message,
        ...(data ? { data } : {}),
      },
    }),
    {
      status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...extraHeaders,
      },
    },
  )
}

export function requireMcpEventPrincipal(
  event: { context?: Record<string, unknown> } | undefined,
): AdminPrincipal {
  const principal = event ? getEventAuthPrincipal(event) : undefined
  if (!principal) {
    throw createError({ statusCode: 401, message: 'Authentication required' })
  }
  return principal
}

export function mcpStructuredActor(
  event: { context?: Record<string, unknown> } | undefined,
): { type: 'user' | 'agent'; id: string } {
  return formatStructuredAuditActor(requireMcpEventPrincipal(event))
}

export function mcpTextActor(
  event: { context?: Record<string, unknown> } | undefined,
): string {
  return formatTextAuditActor(requireMcpEventPrincipal(event))
}

export interface PrepareMcpJsonRpcInput {
  body: unknown
  principal: AdminPrincipal
  effectiveToolNames?: readonly string[]
  extraToolPolicies?: Readonly<Record<string, McpToolPolicy>>
  resourcePolicies?: readonly McpResourcePolicy[]
  promptPolicies?: readonly McpPromptPolicy[]
  scopeItemsForMethod?: (method: string) => readonly string[] | undefined
}

export type PrepareMcpJsonRpcResult =
  | {
    ok: true
    bodyRewritten: boolean
    rewrittenBody: unknown
    fingerprintsById: Map<string | number, string>
    fallbackFingerprint?: string
  }
  | {
    ok: false
    response: Response
    errorCode: string
  }

export function prepareAuthorizedMcpJsonRpc(input: PrepareMcpJsonRpcInput): PrepareMcpJsonRpcResult {
  const { body, principal, effectiveToolNames, extraToolPolicies, resourcePolicies, promptPolicies, scopeItemsForMethod } = input
  const fingerprintsById = new Map<string | number, string>()
  let fallbackFingerprint: string | undefined
  let bodyRewritten = false

  const isBatch = Array.isArray(body)
  const entries: unknown[] = isBatch ? body : [body]
  const rewrittenEntries: unknown[] = [...entries]

  for (let i = 0; i < entries.length; i++) {
    const raw = entries[i]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const entry = raw as { id?: unknown; method?: unknown; params?: unknown }
    const method = typeof entry.method === 'string' ? entry.method : undefined
    if (!method) continue
    const params = entry.params && typeof entry.params === 'object' && !Array.isArray(entry.params)
      ? entry.params as Record<string, unknown>
      : undefined

    if (method === 'tools/call') {
      const toolName = params?.name
      const authz = authorizeMcpToolCall(principal, toolName, params?.arguments, extraToolPolicies)
      if (!authz.ok) {
        return {
          ok: false,
          errorCode: authz.code,
          response: mcpJsonRpcErrorResponse(
            authz.status,
            entry.id,
            authz.status === 401 ? -32001 : -32003,
            authz.message,
            { code: authz.code, ...(typeof toolName === 'string' ? { tool: toolName } : {}) },
            authz.status === 401 ? { 'www-authenticate': 'Bearer realm="mcp"' } : undefined,
          ),
        }
      }
      continue
    }

    if (method === 'resources/read' || method === 'resources/subscribe' || method === 'resources/unsubscribe') {
      const uri = params?.uri
      const authz = authorizeMcpResourceUri(principal, uri, resourcePolicies)
      if (!authz.ok) {
        return {
          ok: false,
          errorCode: authz.code,
          response: mcpJsonRpcErrorResponse(
            authz.status,
            entry.id,
            authz.status === 401 ? -32001 : -32003,
            authz.message,
            { code: authz.code, ...(typeof uri === 'string' ? { uri } : {}) },
            authz.status === 401 ? { 'www-authenticate': 'Bearer realm="mcp"' } : undefined,
          ),
        }
      }
      continue
    }

    if (method === 'prompts/get') {
      const promptName = params?.name
      const authz = authorizeMcpPromptName(principal, promptName, promptPolicies)
      if (!authz.ok) {
        return {
          ok: false,
          errorCode: authz.code,
          response: mcpJsonRpcErrorResponse(
            authz.status,
            entry.id,
            authz.status === 401 ? -32001 : -32003,
            authz.message,
            { code: authz.code, ...(typeof promptName === 'string' ? { prompt: promptName } : {}) },
            authz.status === 401 ? { 'www-authenticate': 'Bearer realm="mcp"' } : undefined,
          ),
        }
      }
      continue
    }

    if (MCP_PAGINATED_LIST_METHODS.has(method)) {
      const scopeItems = scopeItemsForMethod
        ? scopeItemsForMethod(method)
        : method === 'tools/list' ? effectiveToolNames : undefined
      const fp = computeMcpCursorFingerprint(method, principal, scopeItems)
      if (typeof entry.id === 'string' || typeof entry.id === 'number') {
        fingerprintsById.set(entry.id, fp)
      }
      fallbackFingerprint = fp

      if (params && 'cursor' in params && params.cursor !== undefined) {
        const decoded = decodeMcpBoundCursor(params.cursor, fp)
        if (!decoded.ok) {
          return {
            ok: false,
            errorCode: 'invalid_cursor',
            response: mcpJsonRpcErrorResponse(
              400,
              entry.id,
              -32602,
              decoded.message,
              { code: 'invalid_cursor' },
            ),
          }
        }
        rewrittenEntries[i] = {
          ...entry,
          params: {
            ...params,
            cursor: decoded.offset,
          },
        }
        bodyRewritten = true
      }
    }
  }

  return {
    ok: true,
    bodyRewritten,
    rewrittenBody: isBatch ? rewrittenEntries : rewrittenEntries[0],
    fingerprintsById,
    ...(fallbackFingerprint ? { fallbackFingerprint } : {}),
  }
}
