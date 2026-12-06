import { eq } from 'drizzle-orm'
import type { H3Event } from 'nitro/h3'
import { usePostgresAuthDb } from '../../../../db/postgresql/auth-client'
import { authUser } from '../../../../db/postgresql/auth-tables'
import {
  formatStructuredAuditActor,
  formatTextAuditActor,
  FULL_ADMIN_SESSION_PERMISSIONS,
  normalizeVerifiedPermissions,
  resolveAuthTrustedOrigins,
  verifySameOriginCsrf,
  type AdminPrincipal,
  type AuthPrincipal,
  type AuthResource,
  type AuthSurface,
} from './auth-contract'

export interface BetterAuthSessionPayload {
  session: { id: string; userId: string }
  user: { id: string; email: string; name: string; role?: string | null; banned?: boolean | null }
}

export interface BetterAuthRuntimeLike {
  api: {
    getSession: (input: { headers: Headers; returnHeaders?: boolean }) => Promise<
      | BetterAuthSessionPayload
      | null
      | { headers: Headers; response: BetterAuthSessionPayload | null }
    >
    verifyApiKey: (input: { body: { key: string } }) => Promise<{
      valid: boolean
      error: { code?: string; message?: string; details?: { tryAgainIn?: number } } | null
      key: {
        id: string
        referenceId: string
        permissions?: unknown
      } | null
    }>
  }
}

export function extractSetCookieHeaders(headers?: Headers | null): string[] {
  if (!headers) return []
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie().filter(Boolean)
  }
  const single = headers.get('set-cookie')
  return single ? [single] : []
}

export function appendSetCookiesToEvent(event: H3Event, setCookies?: readonly string[]): void {
  if (!setCookies?.length) return
  for (const cookie of setCookies) {
    event.res.headers.append('set-cookie', cookie)
  }
}

export type ExtractedApiKey =
  | { kind: 'none' }
  | { kind: 'key'; key: string }
  | { kind: 'conflict' }

export function extractApiKeyHeader(headers: Headers): ExtractedApiKey {
  const authHeader = headers.get('authorization')?.trim() ?? ''
  const xApiKey = headers.get('x-api-key')?.trim() ?? ''

  let bearerKey = ''
  if (authHeader) {
    const match = /^bearer\s+(.+)$/i.exec(authHeader)
    if (match) {
      bearerKey = match[1]!.trim()
    }
  }

  if (bearerKey && xApiKey) {
    if (bearerKey !== xApiKey) return { kind: 'conflict' }
    return { kind: 'key', key: bearerKey }
  }
  if (bearerKey) return { kind: 'key', key: bearerKey }
  if (xApiKey) return { kind: 'key', key: xApiKey }
  return { kind: 'none' }
}

export type PrincipalResolutionResult =
  | { ok: true; principal: AuthPrincipal; setCookies?: string[] }
  | { ok: false; status: 400 | 401 | 429; code: string; message: string; retryAfterSeconds?: number }

export async function resolveAuthPrincipal(
  headers: Headers,
  auth: BetterAuthRuntimeLike,
): Promise<PrincipalResolutionResult> {
  const extracted = extractApiKeyHeader(headers)
  if (extracted.kind === 'conflict') {
    return {
      ok: false,
      status: 400,
      code: 'ambiguous_credentials',
      message: 'Conflicting Authorization and X-API-Key headers',
    }
  }

  if (extracted.kind === 'key') {
    const verification = await auth.api.verifyApiKey({ body: { key: extracted.key } })
    if (!verification.valid) {
      if (verification.error?.code === 'RATE_LIMITED') {
        const tryAgainInMs = typeof verification.error.details?.tryAgainIn === 'number'
          && Number.isFinite(verification.error.details.tryAgainIn)
          ? verification.error.details.tryAgainIn
          : 60_000
        return {
          ok: false,
          status: 429,
          code: 'rate_limited',
          message: 'API key rate limit exceeded',
          retryAfterSeconds: Math.max(1, Math.ceil(tryAgainInMs / 1000)),
        }
      }
      return {
        ok: false,
        status: 401,
        code: 'invalid_api_key',
        message: 'Invalid or revoked API key',
      }
    }
    if (!verification.key) {
      return {
        ok: false,
        status: 401,
        code: 'invalid_api_key',
        message: 'Invalid or revoked API key',
      }
    }

    const db = usePostgresAuthDb()
    const [owner] = await db
      .select({
        id: authUser.id,
        name: authUser.name,
        email: authUser.email,
        role: authUser.role,
        banned: authUser.banned,
      })
      .from(authUser)
      .where(eq(authUser.id, verification.key.referenceId))
      .limit(1)

    if (!owner || owner.role !== 'admin' || owner.banned) {
      return {
        ok: false,
        status: 401,
        code: 'account_disabled',
        message: 'API key owner is not an active administrator',
      }
    }

    return {
      ok: true,
      principal: {
        type: 'admin',
        id: owner.id,
        name: owner.name,
        email: owner.email,
        via: 'api_key',
        keyId: verification.key.id,
        permissions: normalizeVerifiedPermissions(verification.key.permissions),
      },
    }
  }

  const rawSessionResult = await auth.api.getSession({ headers, returnHeaders: true })
  const isWrapped = rawSessionResult !== null
    && typeof rawSessionResult === 'object'
    && 'response' in rawSessionResult
    && 'headers' in rawSessionResult
  const sessionResult = isWrapped ? rawSessionResult.response : rawSessionResult
  const setCookies = isWrapped ? extractSetCookieHeaders(rawSessionResult.headers) : []

  if (!sessionResult?.user || !sessionResult.session) {
    return { ok: true, principal: { type: 'anonymous' } }
  }

  const { user } = sessionResult
  if (user.role !== 'admin' || user.banned) {
    return { ok: true, principal: { type: 'anonymous' } }
  }

  return {
    ok: true,
    principal: {
      type: 'admin',
      id: user.id,
      name: user.name,
      email: user.email,
      via: 'session',
      permissions: FULL_ADMIN_SESSION_PERMISSIONS,
    },
    ...(setCookies.length ? { setCookies } : {}),
  }
}

export type PermissionToken = `${Exclude<AuthResource, 'surface'>}:${'read' | 'write'}`

export interface AuthorizationRequirement {
  surface?: AuthSurface
  permission?: PermissionToken
  requireSession?: boolean
}

export type AuthorizationResult =
  | { ok: true; principal: AdminPrincipal }
  | { ok: false; status: 401 | 403; code: string; message: string }

export function authorizePrincipal(
  principal: AuthPrincipal,
  requirement: AuthorizationRequirement = {},
): AuthorizationResult {
  if (principal.type !== 'admin') {
    return { ok: false, status: 401, code: 'unauthorized', message: 'Authentication required' }
  }
  if (requirement.requireSession && principal.via !== 'session') {
    return { ok: false, status: 403, code: 'forbidden', message: 'Browser administrator session required' }
  }
  if (principal.via === 'api_key') {
    if (requirement.surface && !principal.permissions.surface?.includes(requirement.surface)) {
      return { ok: false, status: 403, code: 'forbidden', message: 'API key is not authorized for this surface' }
    }
    if (requirement.permission) {
      const [resource, action] = requirement.permission.split(':') as [string, string]
      if (!principal.permissions[resource]?.includes(action)) {
        return { ok: false, status: 403, code: 'forbidden', message: 'API key lacks required permission' }
      }
    }
  }
  return { ok: true, principal }
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export interface RequireAdminOptions extends AuthorizationRequirement {
  csrf?: boolean
  auth?: BetterAuthRuntimeLike
}

export type RequireAdminResult =
  | { ok: true; principal: AdminPrincipal; setCookies?: string[] }
  | { ok: false; response: Response }

function errorResponse(
  status: number,
  code: string,
  message: string,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  })
}

export async function requireAdminPrincipal(
  event: H3Event,
  options: RequireAdminOptions = {},
): Promise<RequireAdminResult> {
  const auth = options.auth ?? await ensureServerAuth(event) as unknown as BetterAuthRuntimeLike
  const resolved = await resolveAuthPrincipal(event.req.headers, auth)
  if (!resolved.ok) {
    const extra: Record<string, string> = {}
    if (resolved.status === 429 && resolved.retryAfterSeconds) {
      extra['retry-after'] = String(resolved.retryAfterSeconds)
    }
    if (resolved.status === 401 && options.surface === 'mcp') {
      extra['www-authenticate'] = 'Bearer realm="mcp"'
    }
    return {
      ok: false,
      response: errorResponse(resolved.status, resolved.code, resolved.message, extra),
    }
  }

  if (resolved.principal.type === 'admin' && resolved.principal.via === 'session' && resolved.setCookies?.length) {
    appendSetCookiesToEvent(event, resolved.setCookies)
  }

  const authorized = authorizePrincipal(resolved.principal, options)
  if (!authorized.ok) {
    const extra: Record<string, string> = {}
    if (authorized.status === 401 && options.surface === 'mcp') {
      extra['www-authenticate'] = 'Bearer realm="mcp"'
    }
    return {
      ok: false,
      response: errorResponse(authorized.status, authorized.code, authorized.message, extra),
    }
  }

  const method = event.req.method.toUpperCase()
  const needsCsrf = options.csrf ?? MUTATING_METHODS.has(method)
  if (authorized.principal.via === 'session' && needsCsrf) {
    const url = new URL(event.req.url)
    const csrf = verifySameOriginCsrf({
      secFetchSite: event.req.headers.get('sec-fetch-site'),
      origin: event.req.headers.get('origin'),
      expectedOrigin: url.origin,
      trustedOrigins: resolveAuthTrustedOrigins(),
    })
    if (!csrf.ok) {
      return {
        ok: false,
        response: errorResponse(403, 'csrf_rejected', 'Cross-origin request rejected'),
      }
    }
  }

  return {
    ok: true,
    principal: authorized.principal,
    ...(resolved.setCookies?.length ? { setCookies: resolved.setCookies } : {}),
  }
}

export function setEventAuthPrincipal(
  event: { context?: Record<string, unknown> },
  principal: AdminPrincipal,
): void {
  if (event.context) {
    event.context.authPrincipal = principal
  }
}

export function getEventAuthPrincipal(
  event: { context?: Record<string, unknown> },
): AdminPrincipal | undefined {
  const candidate = event.context?.authPrincipal
  if (candidate && typeof candidate === 'object' && (candidate as { type?: unknown }).type === 'admin') {
    return candidate as AdminPrincipal
  }
  return undefined
}

export async function requireRestAdminPrincipal(
  event: H3Event,
  options: Omit<RequireAdminOptions, 'surface'> = {},
): Promise<RequireAdminResult> {
  const result = await requireAdminPrincipal(event, { ...options, surface: 'rest' })
  if (result.ok) {
    setEventAuthPrincipal(event, result.principal)
  }
  return result
}

export function injectStructuredActor<T>(body: T, principal: AdminPrincipal | undefined): T {
  if (!principal || !body || typeof body !== 'object' || Array.isArray(body)) return body
  return { ...(body as Record<string, unknown>), actor: formatStructuredAuditActor(principal) } as T
}

export function injectNestedRequestStructuredActor<T>(body: T, principal: AdminPrincipal | undefined): T {
  if (!principal || !body || typeof body !== 'object' || Array.isArray(body)) return body
  const record = body as Record<string, unknown>
  if (!record.request || typeof record.request !== 'object' || Array.isArray(record.request)) return body
  return {
    ...record,
    request: {
      ...(record.request as Record<string, unknown>),
      actor: formatStructuredAuditActor(principal),
    },
  } as T
}

export function injectTextActor<T>(body: T, principal: AdminPrincipal | undefined): T {
  if (!principal || !body || typeof body !== 'object' || Array.isArray(body)) return body
  return { ...(body as Record<string, unknown>), actor: formatTextAuditActor(principal) } as T
}
