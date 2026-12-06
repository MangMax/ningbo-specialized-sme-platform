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
