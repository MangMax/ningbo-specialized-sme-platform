const FORBIDDEN_REDIRECT_PREFIXES = ['/login', '/api', '/mcp'] as const
const REDIRECT_ORIGIN = 'https://local.invalid'
const ENCODED_SLASH_OR_BACKSLASH_RE = /%(?:2f|5c)/gi

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function isForbiddenPathname(pathname: string): boolean {
  const normalized = pathname.toLowerCase()
  return FORBIDDEN_REDIRECT_PREFIXES.some(
    prefix => normalized === prefix || normalized.startsWith(`${prefix}/`),
  )
}

/**
 * Validates and normalizes an in-app post-login redirect target.
 * Allows only single-leading-slash local paths (preserving query and hash),
 * rejecting external/protocol-relative URLs, backslashes, control characters,
 * `/login`, `/api/*`, and `/mcp/*`. Falls back to `fallback` (`/`).
 */
export function sanitizeLocalRedirect(raw: unknown, fallback = '/'): string {
  if (typeof raw !== 'string' || !raw) return fallback
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback
  if (raw.includes('\\') || hasControlChar(raw)) return fallback

  try {
    const parsed = new URL(raw, REDIRECT_ORIGIN)
    if (parsed.origin !== REDIRECT_ORIGIN || parsed.pathname.startsWith('//')) return fallback

    const decodedPath = parsed.pathname.replace(ENCODED_SLASH_OR_BACKSLASH_RE, '/')
    if (decodedPath.startsWith('//') || decodedPath.includes('\\')) return fallback

    const normalized = new URL(decodedPath, REDIRECT_ORIGIN)
    if (normalized.origin !== REDIRECT_ORIGIN || normalized.pathname.startsWith('//')) return fallback

    if (isForbiddenPathname(parsed.pathname) || isForbiddenPathname(normalized.pathname)) {
      return fallback
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return fallback
  }
}

export type LoginNoticeReason = 'expired' | 'signed_out'

export function parseLoginNoticeReason(raw: unknown): LoginNoticeReason | null {
  if (raw === 'expired' || raw === 'signed_out') return raw
  return null
}

export function buildLoginRouteLocation(options: {
  redirect?: unknown
  reason?: LoginNoticeReason
} = {}): { path: '/login'; query: Record<string, string> } {
  const query: Record<string, string> = {}
  const target = sanitizeLocalRedirect(options.redirect)
  if (target !== '/') {
    query.redirect = target
  }
  if (options.reason) {
    query.reason = options.reason
  }
  return { path: '/login', query }
}

export function extractFetchErrorStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null
  const err = error as {
    statusCode?: unknown
    status?: unknown
    response?: { status?: unknown }
    data?: { statusCode?: unknown; status?: unknown }
  }
  const candidate = err.statusCode ?? err.status ?? err.response?.status ?? err.data?.statusCode ?? err.data?.status
  return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null
}

export function isAuthStatusError(error: unknown, status: 401 | 403): boolean {
  return extractFetchErrorStatus(error) === status
}

export function isProtectedAppApiRequest(request: unknown, baseOrigin = REDIRECT_ORIGIN): boolean {
  let rawUrl = ''
  if (typeof request === 'string') {
    rawUrl = request
  } else if (request instanceof URL) {
    rawUrl = request.toString()
  } else if (request && typeof request === 'object' && 'url' in request && typeof (request as { url?: unknown }).url === 'string') {
    rawUrl = (request as { url: string }).url
  }
  if (!rawUrl) return false

  try {
    const parsed = new URL(rawUrl, baseOrigin)
    if (parsed.origin !== baseOrigin) return false
    const path = parsed.pathname.toLowerCase()
    if (path !== '/api' && !path.startsWith('/api/')) return false
    if (path === '/api/auth' || path.startsWith('/api/auth/')) return false
    if (path === '/api/health') return false
    return true
  } catch {
    return false
  }
}
