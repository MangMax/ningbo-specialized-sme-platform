import { describe, expect, it, vi } from 'vitest'
import {
  buildLoginRouteLocation,
  extractFetchErrorStatus,
  isProtectedAppApiRequest,
  parseLoginNoticeReason,
  sanitizeLocalRedirect,
} from '../../../layers/core/lib/auth-redirect'
import {
  clearSensitiveQueryCache,
  createSessionExpiryCoordinator,
  mapLoginErrorMessage,
} from '../../../layers/core/lib/admin-auth-client'
import { describeFetchError } from '../../../layers/core/lib/file-content-status'
import { clientPage } from '../../../layers/core/lib/client-logging/contract'
import { installAppModules } from '../../../lib/app-modules'
import { appManifests } from '../../../lib/installed-manifests'

describe('sanitizeLocalRedirect', () => {
  it('preserves valid in-app deep links including query parameters and hash fragments', () => {
    expect(sanitizeLocalRedirect('/')).toBe('/')
    expect(sanitizeLocalRedirect('/roster')).toBe('/roster')
    expect(sanitizeLocalRedirect('/current-enterprises?q=%E5%AE%81%E6%B3%A2&page=2#detail'))
      .toBe('/current-enterprises?q=%E5%AE%81%E6%B3%A2&page=2#detail')
    expect(sanitizeLocalRedirect('/enterprises/42?tab=history&from=roster#timeline'))
      .toBe('/enterprises/42?tab=history&from=roster#timeline')
  })

  it('rejects external, protocol-relative, backslash, encoded-slash, control-char, and non-string redirects', () => {
    const invalidTargets: unknown[] = [
      '',
      null,
      undefined,
      123,
      ['/roster', '//evil.example'],
      'https://evil.example/roster',
      'http://127.0.0.1:3000/roster',
      '//evil.example/roster',
      '///evil.example/roster',
      '/\\evil.example',
      '/roster\\evil',
      '/%2f/evil.example',
      '/%5cevil.example',
      'javascript:alert(1)',
      'data:text/html,<h1>x</h1>',
      '/roster\nSet-Cookie: a=1',
      '/roster\r\n',
      'roster',
    ]
    for (const target of invalidTargets) {
      expect(sanitizeLocalRedirect(target), `target=${String(target)}`).toBe('/')
    }
  })

  it('rejects /login, /api/*, and /mcp/* redirects and falls back to /', () => {
    const forbidden = [
      '/login',
      '/login?redirect=/roster',
      '/login/callback',
      '/LOGIN',
      '/api',
      '/api/health',
      '/api/auth/get-session',
      '/api/core/enterprises',
      '/mcp',
      '/mcp/tools',
    ]
    for (const target of forbidden) {
      expect(sanitizeLocalRedirect(target), `target=${target}`).toBe('/')
    }
  })
})

describe('buildLoginRouteLocation and parseLoginNoticeReason', () => {
  it('builds login route preserving safe deep links and valid notice reasons', () => {
    expect(buildLoginRouteLocation({
      redirect: '/current-enterprises?q=abc#row-3',
      reason: 'expired',
    })).toEqual({
      path: '/login',
      query: {
        redirect: '/current-enterprises?q=abc#row-3',
        reason: 'expired',
      },
    })

    expect(buildLoginRouteLocation({
      redirect: 'https://evil.example/steal',
      reason: 'signed_out',
    })).toEqual({
      path: '/login',
      query: {
        reason: 'signed_out',
      },
    })

    expect(parseLoginNoticeReason('expired')).toBe('expired')
    expect(parseLoginNoticeReason('signed_out')).toBe('signed_out')
    expect(parseLoginNoticeReason('other')).toBeNull()
    expect(parseLoginNoticeReason(['expired'])).toBeNull()
  })
})

describe('isProtectedAppApiRequest and extractFetchErrorStatus', () => {
  it('distinguishes protected app API paths from auth endpoints, /api/health, and cross-origin URLs', () => {
    const origin = 'http://127.0.0.1:3000'
    expect(isProtectedAppApiRequest('/api/core/enterprises?page=1', origin)).toBe(true)
    expect(isProtectedAppApiRequest('http://127.0.0.1:3000/api/roster', origin)).toBe(true)
    expect(isProtectedAppApiRequest('/api/files/12', origin)).toBe(true)

    expect(isProtectedAppApiRequest('/api/auth/sign-in/email', origin)).toBe(false)
    expect(isProtectedAppApiRequest('/api/auth/get-session', origin)).toBe(false)
    expect(isProtectedAppApiRequest('/api/health', origin)).toBe(false)
    expect(isProtectedAppApiRequest('https://other.example/api/roster', origin)).toBe(false)
    expect(isProtectedAppApiRequest('/roster', origin)).toBe(false)
  })

  it('extracts status from FetchError / response shapes', () => {
    expect(extractFetchErrorStatus({ statusCode: 401 })).toBe(401)
    expect(extractFetchErrorStatus({ status: 403 })).toBe(403)
    expect(extractFetchErrorStatus({ response: { status: 429 } })).toBe(429)
    expect(extractFetchErrorStatus({ data: { statusCode: 503 } })).toBe(503)
    expect(extractFetchErrorStatus(null)).toBeNull()
  })
})

describe('clearSensitiveQueryCache and createSessionExpiryCoordinator', () => {
  it('cancels in-flight queries and removes all cached entries', () => {
    const entries = [{ key: ['enterprises'] }, { key: ['files'] }]
    const cancelQueries = vi.fn()
    const remove = vi.fn()
    const cleared = clearSensitiveQueryCache({
      cancelQueries,
      getEntries: () => entries,
      remove,
    })
    expect(cleared).toBe(2)
    expect(cancelQueries).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenNthCalledWith(1, entries[0])
    expect(remove).toHaveBeenNthCalledWith(2, entries[1])
  })

  it('clears sensitive caches and redirects to /login with current deep link on 401, deduplicating concurrent bursts', async () => {
    let releaseNav!: () => void
    const navGate = new Promise<void>((resolve) => { releaseNav = resolve })
    const clearLocalSession = vi.fn()
    const clearSensitiveCaches = vi.fn()
    const notifyExpired = vi.fn()
    const navigateToLogin = vi.fn(() => navGate)

    const coordinator = createSessionExpiryCoordinator({
      isSigningOut: () => false,
      getCurrentPath: () => '/current-enterprises',
      getCurrentFullPath: () => '/current-enterprises?q=nb&page=2#top',
      clearLocalSession,
      clearSensitiveCaches,
      notifyExpired,
      navigateToLogin,
    })

    const p1 = coordinator.handleApiResponseError('/api/roster', 401, 'http://127.0.0.1:3000')
    const p2 = coordinator.handleApiResponseError('/api/files', 401, 'http://127.0.0.1:3000')
    const p3 = coordinator.handleQueryOrMutationError({ statusCode: 401 })

    releaseNav()
    const results = await Promise.all([p1, p2, p3])
    expect(results).toEqual([true, false, false])
    expect(clearLocalSession).toHaveBeenCalledTimes(1)
    expect(clearSensitiveCaches).toHaveBeenCalledTimes(1)
    expect(notifyExpired).toHaveBeenCalledTimes(1)
    expect(navigateToLogin).toHaveBeenCalledWith({
      path: '/login',
      query: {
        redirect: '/current-enterprises?q=nb&page=2#top',
        reason: 'expired',
      },
    })
  })

  it('keeps 403 forbidden and 200 read-only independent: never clears caches or redirects to login', async () => {
    const clearLocalSession = vi.fn()
    const clearSensitiveCaches = vi.fn()
    const notifyExpired = vi.fn()
    const navigateToLogin = vi.fn()

    const coordinator = createSessionExpiryCoordinator({
      isSigningOut: () => false,
      getCurrentPath: () => '/enterprise-library',
      getCurrentFullPath: () => '/enterprise-library?page=1',
      clearLocalSession,
      clearSensitiveCaches,
      notifyExpired,
      navigateToLogin,
    })

    expect(await coordinator.handleApiResponseError('/api/core/enterprises', 403, 'http://127.0.0.1:3000')).toBe(false)
    expect(await coordinator.handleQueryOrMutationError({ statusCode: 403 })).toBe(false)
    expect(await coordinator.handleApiResponseError('/api/roster/browser-context', 200, 'http://127.0.0.1:3000')).toBe(false)
    expect(await coordinator.handleApiResponseError('/api/auth/sign-in/email', 401, 'http://127.0.0.1:3000')).toBe(false)

    expect(clearLocalSession).not.toHaveBeenCalled()
    expect(clearSensitiveCaches).not.toHaveBeenCalled()
    expect(notifyExpired).not.toHaveBeenCalled()
    expect(navigateToLogin).not.toHaveBeenCalled()
  })

  it('ignores 401 during manual sign-out or while already on /login', async () => {
    let signingOut = true
    let path = '/roster'
    const navigateToLogin = vi.fn()

    const coordinator = createSessionExpiryCoordinator({
      isSigningOut: () => signingOut,
      getCurrentPath: () => path,
      getCurrentFullPath: () => path,
      clearLocalSession: vi.fn(),
      clearSensitiveCaches: vi.fn(),
      notifyExpired: vi.fn(),
      navigateToLogin,
    })

    expect(await coordinator.handleSessionExpired()).toBe(false)
    signingOut = false
    path = '/login'
    expect(await coordinator.handleSessionExpired()).toBe(false)
    expect(navigateToLogin).not.toHaveBeenCalled()
  })
})

describe('describeFetchError, mapLoginErrorMessage, and login clientPage registration', () => {
  it('formats 401 and 403 errors clearly while preserving server messages', () => {
    expect(describeFetchError({ statusCode: 401 })).toBe('当前会话已失效，请重新登录。')
    expect(describeFetchError({ statusCode: 403 })).toBe('当前账号无权执行此操作，已保留当前页面数据。')
    expect(describeFetchError({ statusCode: 403, data: { error: { message: '需要浏览器管理员会话' } } }))
      .toBe('需要浏览器管理员会话')
  })

  it('maps Better Auth sign-in errors to user-facing Chinese copy', () => {
    expect(mapLoginErrorMessage({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' })).toContain('邮箱或密码不正确')
    expect(mapLoginErrorMessage({ status: 403, code: 'BANNED' })).toContain('无法登录')
    expect(mapLoginErrorMessage({ status: 429 })).toContain('过于频繁')
    expect(mapLoginErrorMessage({ status: 503 })).toContain('暂不可用')
  })

  it('registers /login as clientPage "login" in core manifest', () => {
    installAppModules(appManifests)
    expect(clientPage('/login')).toBe('login')
  })
})
