import { and, eq } from 'drizzle-orm'
import { defineHandler } from 'nitro/h3'
import { usePostgresAuthDb } from '../db/postgresql/auth-client'
import { authSession } from '../db/postgresql/auth-tables'
import {
  ALLOWED_AUTH_HTTP_ENDPOINTS,
  AUTH_HTTP_CSRF_ENDPOINTS,
  projectAuthHttpBody,
  resolveAuthTrustedOrigins,
  verifySameOriginCsrf,
} from '../layers/core/server/utils/auth-contract'

import { setRequestLogMetadata } from '../layers/core/lib/logging'

const MAX_AUTH_BODY_BYTES = 16 * 1024

function jsonResponse(status: number, body: unknown, setCookies: readonly string[] = []): Response {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  for (const cookie of setCookies) {
    headers.append('set-cookie', cookie)
  }
  return new Response(JSON.stringify(body), { status, headers })
}

function normalizeAuthSubpath(pathname: string): string {
  const prefix = '/api/auth'
  if (!pathname.startsWith(prefix)) return ''
  const tail = pathname.slice(prefix.length)
  if (!tail || tail === '/') return '/'
  return tail.length > 1 && tail.endsWith('/') ? tail.slice(0, -1) : tail
}

function buildProjectedResponse(upstream: Response, projectedBody: string | null): Response {
  const headers = new Headers(upstream.headers)
  if (projectedBody !== null) headers.delete('content-length')
  headers.set('cache-control', 'no-store')
  if (projectedBody !== null) {
    headers.set('content-type', 'application/json; charset=utf-8')
    return new Response(projectedBody, { status: upstream.status, headers })
  }
  return new Response(upstream.body, { status: upstream.status, headers })
}

export default defineHandler(async (event) => {
  const request = event.req
  const url = new URL(request.url)
  const method = request.method.toUpperCase()
  const subpath = normalizeAuthSubpath(url.pathname)
  const routeKey = `${method} ${subpath}`

  if (!ALLOWED_AUTH_HTTP_ENDPOINTS.has(routeKey)) {
    return jsonResponse(404, { error: { code: 'not_found', message: 'Not Found' } })
  }

  if (AUTH_HTTP_CSRF_ENDPOINTS.has(routeKey)) {
    const csrf = verifySameOriginCsrf({
      secFetchSite: request.headers.get('sec-fetch-site'),
      origin: request.headers.get('origin'),
      expectedOrigin: url.origin,
      trustedOrigins: resolveAuthTrustedOrigins(),
    })
    if (!csrf.ok) {
      return jsonResponse(403, { error: { code: 'csrf_rejected', message: 'Cross-origin request rejected' } })
    }
  }

  const auth = await ensureServerAuth(event)

  if (routeKey === 'POST /revoke-session') {
    const rawText = await request.text()
    if (Buffer.byteLength(rawText, 'utf8') > MAX_AUTH_BODY_BYTES) {
      return jsonResponse(413, { error: { code: 'payload_too_large', message: 'Payload too large' } })
    }
    let parsed: unknown
    try {
      parsed = rawText ? JSON.parse(rawText) : null
    } catch {
      return jsonResponse(400, { error: { code: 'invalid_json', message: 'Invalid JSON body' } })
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse(400, { error: { code: 'invalid_body', message: 'JSON object required' } })
    }
    const body = parsed as Record<string, unknown>
    const targetId = typeof body.id === 'string' ? body.id.trim() : ''
    if (!targetId || Object.prototype.hasOwnProperty.call(body, 'token')) {
      return jsonResponse(400, { error: { code: 'invalid_body', message: 'Public session id is required' } })
    }

    const sessionResult = await auth.api.getSession({ headers: request.headers, returnHeaders: true })
    const current = sessionResult.response
    if (!current?.session || !current.user || current.user.role !== 'admin' || current.user.banned) {
      return jsonResponse(401, { error: { code: 'unauthorized', message: 'Authentication required' } })
    }

    setRequestLogMetadata(event, { actor: { type: 'admin', id: current.user.id, via: 'session' } })
    const authDb = usePostgresAuthDb()
    const [target] = await authDb
      .select({ id: authSession.id, token: authSession.token })
      .from(authSession)
      .where(and(eq(authSession.id, targetId), eq(authSession.userId, current.user.id)))
      .limit(1)

    if (!target) {
      const renewalCookies = sessionResult.headers.getSetCookie()
      return jsonResponse(404, { error: { code: 'not_found', message: 'Session not found' } }, renewalCookies)
    }

    const revoked = await auth.api.revokeSession({
      headers: request.headers,
      body: { token: target.token },
      returnHeaders: true,
    })
    const revokeCookies = revoked.headers.getSetCookie()
    const responseCookies = target.id === current.session.id
      ? revokeCookies
      : [...sessionResult.headers.getSetCookie(), ...revokeCookies]
    return jsonResponse(200, { status: Boolean(revoked.response?.status) }, responseCookies)
  }

  if (routeKey === 'POST /change-password' || routeKey === 'POST /sign-out' || routeKey === 'POST /revoke-sessions') {
    // Capture the current actor before validating the body or changing the session.
    const current = await auth.api.getSession({ headers: request.headers, query: { disableRefresh: true } }).catch(() => null)
    if (current?.user.role === 'admin' && !current.user.banned) {
      setRequestLogMetadata(event, { actor: { type: 'admin', id: current.user.id, via: 'session' } })
    }
  }

  let forwardRequest = request
  if (routeKey === 'POST /change-password') {
    const rawText = await request.text()
    if (Buffer.byteLength(rawText, 'utf8') > MAX_AUTH_BODY_BYTES) {
      return jsonResponse(413, { error: { code: 'payload_too_large', message: 'Payload too large' } })
    }
    let parsed: unknown
    try {
      parsed = rawText ? JSON.parse(rawText) : {}
    } catch {
      return jsonResponse(400, { error: { code: 'invalid_json', message: 'Invalid JSON body' } })
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse(400, { error: { code: 'invalid_body', message: 'JSON object required' } })
    }
    const headers = new Headers(request.headers)
    headers.set('content-type', 'application/json')
    headers.delete('content-length')
    forwardRequest = new Request(request.url, {
      method: request.method,
      headers,
      body: JSON.stringify({
        ...(parsed as Record<string, unknown>),
        revokeOtherSessions: true,
      }),
    })
  }

  const upstream = await auth.handler(forwardRequest)
  const contentType = (upstream.headers.get('content-type') ?? '').toLowerCase()
  const shouldProject = upstream.ok
    && contentType.includes('application/json')
    && (subpath === '/sign-in/email' || subpath === '/get-session' || subpath === '/change-password')

  if (!shouldProject) {
    return buildProjectedResponse(upstream, null)
  }

  const text = await upstream.text()
  if (!text) {
    return buildProjectedResponse(upstream, text)
  }
  try {
    const parsed = JSON.parse(text)
    if ((subpath === '/sign-in/email' || subpath === '/change-password') && parsed?.user?.role === 'admin' && !parsed.user.banned && typeof parsed.user.id === 'string') {
      setRequestLogMetadata(event, { actor: { type: 'admin', id: parsed.user.id, via: 'session' } })
    }
    const projected = projectAuthHttpBody(subpath, parsed)
    return buildProjectedResponse(upstream, JSON.stringify(projected))
  } catch {
    return buildProjectedResponse(upstream, text)
  }
})
