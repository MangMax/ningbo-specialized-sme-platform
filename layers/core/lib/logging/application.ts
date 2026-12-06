import type { LogFilter, LogPolicyPatch } from './contract'
import { logActorFromPrincipal } from './privacy'
import { LogServiceError, type LogService } from './service'

export type LogAction = 'list' | 'detail' | 'policy' | 'setPolicy' | 'clear'
export type LogActionSurface = 'rest' | 'mcp'

export interface LogActionPrincipal {
  type: 'admin' | 'anonymous' | 'service'
  id?: string
  via?: 'session' | 'api_key' | 'nitro_schedule'
  permissions?: Readonly<Record<string, readonly string[]>>
}

export interface DispatchLogActionOptions {
  surface?: LogActionSurface
  requestId?: string
  traceId?: string
}

const WRITE_LOG_ACTIONS = new Set<LogAction>(['setPolicy', 'clear'])

export function authorizeLogAction(
  action: LogAction,
  principal: LogActionPrincipal | null | undefined,
  surface?: LogActionSurface,
): { ok: true; principal: LogActionPrincipal } | { ok: false; status: 401 | 403; code: 'log_access_denied' | 'forbidden' } {
  if (!principal || principal.type !== 'admin') {
    return { ok: false, status: 401, code: 'log_access_denied' }
  }
  if (WRITE_LOG_ACTIONS.has(action)) {
    if (principal.via !== 'session') {
      return { ok: false, status: 403, code: 'forbidden' }
    }
    return { ok: true, principal }
  }
  if (principal.via === 'session') {
    return { ok: true, principal }
  }
  if (principal.via === 'api_key') {
    const permissions = principal.permissions
    if (!surface || !permissions?.surface?.includes(surface)) {
      return { ok: false, status: 403, code: 'forbidden' }
    }
    if (!permissions?.logs?.includes('read')) {
      return { ok: false, status: 403, code: 'forbidden' }
    }
    return { ok: true, principal }
  }
  return { ok: false, status: 403, code: 'forbidden' }
}

/** Single protected application boundary, shared by REST and MCP. No business DB handle. */
export async function dispatchLogAction(
  service: LogService,
  action: LogAction,
  input: Record<string, unknown>,
  principal: LogActionPrincipal | null | undefined,
  options?: DispatchLogActionOptions,
) {
  const headers = { 'cache-control': 'no-store' }
  const authz = authorizeLogAction(action, principal, options?.surface)
  if (!authz.ok) return { status: authz.status, headers, body: { error: { code: authz.code } } }
  const auditContext = {
    ...(options?.requestId ? { requestId: options.requestId } : {}),
    ...(options?.traceId ? { traceId: options.traceId } : {}),
    actor: logActorFromPrincipal(authz.principal),
  }
  try {
    let body: unknown
    switch (action) {
      case 'list': body = await service.list(input as LogFilter); break
      case 'detail': body = await service.detail(input.id as string); if (!body) return { status: 404, headers, body: { error: { code: 'log_not_found' } } }; break
      case 'policy': body = await service.policy(); break
      case 'setPolicy': body = await service.setPolicy(input as unknown as LogPolicyPatch, auditContext); break
      case 'clear': body = await service.clear(input as unknown as LogFilter & { confirm: boolean }, auditContext); break
    }
    return { status: 200, headers, body }
  } catch (error) {
    return { status: error instanceof LogServiceError ? error.statusCode : 503, headers, body: { error: { code: error instanceof LogServiceError ? error.code : 'logging_unavailable' }, status: service.status() } }
  }
}
