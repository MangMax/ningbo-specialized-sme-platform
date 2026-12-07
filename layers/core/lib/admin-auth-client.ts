import {
  buildLoginRouteLocation,
  extractFetchErrorStatus,
  isProtectedAppApiRequest,
} from './auth-redirect'

export interface ClearableQueryCache {
  cancelQueries: () => void
  getEntries: () => readonly unknown[]
  remove: (entry: never) => void
}

/**
 * Cancels all in-flight Pinia Colada queries and removes every cached entry
 * so sensitive business data is purged from memory on logout or session expiry.
 */
export function clearSensitiveQueryCache(queryCache: ClearableQueryCache | null | undefined): number {
  if (!queryCache) return 0
  queryCache.cancelQueries()
  const entries = [...queryCache.getEntries()]
  for (const entry of entries) {
    queryCache.remove(entry as never)
  }
  return entries.length
}

export interface SessionExpiryCoordinatorDeps {
  isSigningOut: () => boolean
  getCurrentPath: () => string
  getCurrentFullPath: () => string
  clearLocalSession: () => void
  clearSensitiveCaches: () => void
  notifyExpired: () => void
  navigateToLogin: (location: { path: '/login'; query: Record<string, string> }) => Promise<unknown> | unknown
}

/**
 * Coordinates 401 / session-revocation handling:
 * - Ignores 403 (forbidden) and 200 (read-only) completely.
 * - Deduplicates concurrent 401 bursts.
 * - Ignores requests while signing out or already on `/login`.
 * - Purges sensitive caches & local session BEFORE navigating to `/login`.
 */
export function createSessionExpiryCoordinator(deps: SessionExpiryCoordinatorDeps) {
  let inFlight: Promise<void> | null = null

  async function handleSessionExpired(overrideFullPath?: string): Promise<boolean> {
    if (deps.isSigningOut()) return false
    const currentPath = deps.getCurrentPath()
    if (currentPath === '/login' || currentPath.startsWith('/login/')) return false

    if (inFlight) {
      await inFlight
      return false
    }

    const redirectTarget = overrideFullPath ?? deps.getCurrentFullPath()
    inFlight = (async () => {
      deps.clearLocalSession()
      deps.clearSensitiveCaches()
      deps.notifyExpired()
      await deps.navigateToLogin(
        buildLoginRouteLocation({ redirect: redirectTarget, reason: 'expired' }),
      )
    })().finally(() => {
      inFlight = null
    })

    await inFlight
    return true
  }

  function handleApiResponseError(request: unknown, status: number | null, baseOrigin?: string): Promise<boolean> {
    if (status !== 401) return Promise.resolve(false)
    if (!isProtectedAppApiRequest(request, baseOrigin)) return Promise.resolve(false)
    return handleSessionExpired()
  }

  function handleQueryOrMutationError(error: unknown): Promise<boolean> {
    if (extractFetchErrorStatus(error) !== 401) return Promise.resolve(false)
    return handleSessionExpired()
  }

  return {
    handleSessionExpired,
    handleApiResponseError,
    handleQueryOrMutationError,
  }
}

export type ProtectedApiUnauthorizedHandler = (
  request: RequestInfo | URL,
  status: number,
  baseOrigin: string,
) => Promise<boolean> | boolean

const protectedApiUnauthorizedHandlers = new Set<ProtectedApiUnauthorizedHandler>()

/**
 * Registers a client-side 401 handler for application-owned protected fetch calls
 * (e.g. file byte/Range previews and artifact downloads) without patching `window.fetch`.
 */
export function registerProtectedApiUnauthorizedHandler(
  handler: ProtectedApiUnauthorizedHandler,
): () => void {
  protectedApiUnauthorizedHandlers.add(handler)
  return () => {
    protectedApiUnauthorizedHandlers.delete(handler)
  }
}

/**
 * Application-owned `fetch` boundary for protected in-app binary/streaming/Range endpoints.
 * - Preserves streaming, binary bodies, Range requests, AbortSignal, 403, and transient errors.
 * - Routes 401 on protected same-origin `/api/*` requests into the shared session-expiry flow.
 * - Never treats aborted requests, static assets, `/api/auth/*`, `/api/health`, or third-party URLs as session expiry.
 */
export async function fetchProtectedAppResource(
  input: RequestInfo | URL,
  init?: RequestInit,
  options?: { fetchImpl?: typeof fetch; baseOrigin?: string },
): Promise<Response> {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch
  const response = await fetchImpl(input, init)
  if (response.status !== 401 || init?.signal?.aborted) {
    return response
  }

  const baseOrigin = options?.baseOrigin
    ?? (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : undefined)
  if (!baseOrigin || !isProtectedAppApiRequest(input, baseOrigin)) {
    return response
  }

  if (protectedApiUnauthorizedHandlers.size > 0) {
    await Promise.all(
      [...protectedApiUnauthorizedHandlers].map(handler =>
        Promise.resolve(handler(input, response.status, baseOrigin)),
      ),
    )
  }
  return response
}

/**
 * Maps Better Auth sign-in errors to concise Chinese messages for the login form.
 */
export function mapLoginErrorMessage(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return '登录失败，请核对邮箱和密码后重试。'
  }
  const err = error as {
    code?: unknown
    status?: unknown
    statusCode?: unknown
    message?: unknown
    response?: { status?: unknown }
  }
  const code = typeof err.code === 'string' ? err.code.toUpperCase() : ''
  const status = extractFetchErrorStatus(err)

  if (status === 429 || code.includes('TOO_MANY') || code.includes('RATE_LIMIT')) {
    return '登录尝试过于频繁，请稍后重试。'
  }
  if (
    status === 401
    || code === 'INVALID_EMAIL_OR_PASSWORD'
    || code === 'CREDENTIAL_ACCOUNT_NOT_FOUND'
    || code === 'INVALID_PASSWORD'
  ) {
    return '邮箱或密码不正确，请核对后重试。'
  }
  if (status === 403 || code.includes('BANNED') || code.includes('FORBIDDEN')) {
    return '当前账号无法登录，请联系系统管理员。'
  }
  if (status !== null && status >= 500) {
    return '登录服务暂不可用，请稍后重试。'
  }
  return '登录失败，请检查网络连接或核对凭据后重试。'
}
