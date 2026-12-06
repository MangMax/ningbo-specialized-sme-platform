import { defineHandler } from 'nitro/h3'
import {
  ALLOWED_AUTH_HTTP_ENDPOINTS,
  AUTH_HTTP_CSRF_ENDPOINTS,
  projectAuthHttpBody,
  resolveAuthTrustedOrigins,
  verifySameOriginCsrf,
} from '../layers/core/server/utils/auth-contract'

const MAX_AUTH_BODY_BYTES = 16 * 1024

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function normalizeAuthSubpath(pathname: string): string {
  const prefix = '/api/auth'
  if (!pathname.startsWith(prefix)) return ''
  const tail = pathname.slice(prefix.length)
  if (!tail || tail === '/') return '/'
  return tail.length > 1 && tail.endsWith('/') ? tail.slice(0, -1) : tail
}

function buildProjectedResponse(subpath: string, upstream: Response, projectedBody: string | null): Response {
  const headers = new Headers()
  upstream.headers.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') return
    if (projectedBody !== null && key.toLowerCase() === 'content-length') return
    headers.append(key, value)
  })
  const setCookies = typeof upstream.headers.getSetCookie === 'function'
    ? upstream.headers.getSetCookie()
    : []
  for (const cookie of setCookies) {
    headers.append('set-cookie', cookie)
  }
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
    return buildProjectedResponse(subpath, upstream, null)
  }

  const text = await upstream.text()
  if (!text) {
    return buildProjectedResponse(subpath, upstream, text)
  }
  try {
    const parsed = JSON.parse(text)
    const projected = projectAuthHttpBody(subpath, parsed)
    return buildProjectedResponse(subpath, upstream, JSON.stringify(projected))
  } catch {
    return buildProjectedResponse(subpath, upstream, text)
  }
})
