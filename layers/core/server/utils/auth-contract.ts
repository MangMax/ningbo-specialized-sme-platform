export type AuthSurface = 'rest' | 'mcp'
export type AuthResource = 'surface' | 'business' | 'files' | 'jobs' | 'logs'
export type AuthPermissionMap = Record<string, string[]>

export interface AdminPrincipal {
  type: 'admin'
  id: string
  name: string
  email: string
  via: 'session' | 'api_key'
  keyId?: string
  permissions: AuthPermissionMap
}

export interface AnonymousPrincipal {
  type: 'anonymous'
}

export interface ScheduledServicePrincipal {
  type: 'service'
  id: string
  via: 'nitro_schedule'
}

export type AuthPrincipal = AdminPrincipal | AnonymousPrincipal | ScheduledServicePrincipal

export const FULL_ADMIN_SESSION_PERMISSIONS: Readonly<AuthPermissionMap> = Object.freeze({
  surface: ['rest', 'mcp'],
  business: ['read', 'write'],
  files: ['read', 'write'],
  jobs: ['read', 'write'],
  logs: ['read', 'write'],
})

export const AUTH_API_KEY_PRESETS = {
  mcp_readonly: {
    prefix: 'nbmcp_',
    permissions: {
      surface: ['mcp'],
      business: ['read'],
      files: ['read'],
      jobs: ['read'],
    },
  },
  mcp_ingestion: {
    prefix: 'nbmcp_',
    permissions: {
      surface: ['mcp'],
      business: ['read', 'write'],
      files: ['read', 'write'],
      jobs: ['read', 'write'],
    },
  },
  rest_readonly: {
    prefix: 'nbrest_',
    permissions: {
      surface: ['rest'],
      business: ['read'],
      files: ['read'],
      jobs: ['read'],
    },
  },
  rest_automation: {
    prefix: 'nbrest_',
    permissions: {
      surface: ['rest'],
      business: ['read', 'write'],
      files: ['read', 'write'],
      jobs: ['read', 'write'],
    },
  },
  ops_logs_read: {
    prefix: 'nblogs_',
    permissions: {
      surface: ['rest', 'mcp'],
      logs: ['read'],
    },
  },
} as const satisfies Record<string, { prefix: string; permissions: AuthPermissionMap }>

export type AuthApiKeyPreset = keyof typeof AUTH_API_KEY_PRESETS

export function isAuthApiKeyPreset(value: unknown): value is AuthApiKeyPreset {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(AUTH_API_KEY_PRESETS, value)
}

export function clonePresetPermissions(preset: AuthApiKeyPreset): AuthPermissionMap {
  const source = AUTH_API_KEY_PRESETS[preset].permissions
  return Object.fromEntries(Object.entries(source).map(([k, v]) => [k, [...v]]))
}

export const ALLOWED_AUTH_HTTP_ENDPOINTS = new Set([
  'POST /sign-in/email',
  'GET /get-session',
  'POST /sign-out',
  'POST /change-password',
  'POST /revoke-session',
  'POST /revoke-sessions',
  'GET /ok',
])

export const AUTH_HTTP_CSRF_ENDPOINTS = new Set([
  'POST /sign-out',
  'POST /change-password',
  'POST /revoke-session',
  'POST /revoke-sessions',
])

export const DISABLED_AUTH_PATHS = [
  '/sign-up/email',
  '/api-key/create',
  '/api-key/delete',
  '/api-key/get',
  '/api-key/list',
  '/api-key/update',
] as const

export const DEFAULT_API_KEY_RPM = 600
export const API_KEY_RATE_LIMIT_WINDOW_MS = 60_000
export const SESSION_EXPIRES_IN_SECONDS = 60 * 60 * 24 * 7
export const SESSION_UPDATE_AGE_SECONDS = 60 * 60 * 24

export function resolveApiKeyRpm(raw = process.env.NUXT_AUTH_API_KEY_RPM): number {
  if (!raw) return DEFAULT_API_KEY_RPM
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100_000) return DEFAULT_API_KEY_RPM
  return parsed
}

export function resolveAuthTrustedOrigins(extra?: string[]): string[] {
  const candidates = [
    process.env.NUXT_PUBLIC_SITE_URL,
    ...(process.env.NUXT_AUTH_TRUSTED_ORIGINS ?? '').split(','),
    ...(extra ?? []),
  ]
  const origins = new Set<string>()
  for (const item of candidates) {
    const trimmed = item?.trim()
    if (!trimmed) continue
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        origins.add(parsed.origin)
      }
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return [...origins]
}

/**
 * Forces Secure cookies in production (regardless of internal/loopback baseURL)
 * and whenever NUXT_PUBLIC_SITE_URL uses HTTPS, while preserving local HTTP dev.
 */
export function shouldUseSecureAuthCookies(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === 'production') return true
  const siteUrl = env.NUXT_PUBLIC_SITE_URL?.trim()
  if (siteUrl) {
    try {
      return new URL(siteUrl).protocol === 'https:'
    } catch {
      return false
    }
  }
  return false
}

export function sanitizeUserAgent(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const cleaned = value.replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ').trim()
  if (!cleaned) return null
  return cleaned.slice(0, 256)
}

/**
 * Validates an already-parsed permissions object returned by `@better-auth/api-key`'s
 * `verifyApiKey` (which calls `safeJSONParse` internally; never double `JSON.parse`).
 * Invalid, null, or unexpected shapes collapse to an empty permission map (causing 403).
 */
export function normalizeVerifiedPermissions(raw: unknown): AuthPermissionMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const result: AuthPermissionMap = {}
  for (const [resource, actions] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(actions)) return {}
    const validActions: string[] = []
    for (const action of actions) {
      if (typeof action !== 'string' || !action) return {}
      validActions.push(action)
    }
    if (validActions.length) result[resource] = validActions
  }
  return result
}

export function parseStoredPermissions(raw: string | null | undefined): AuthPermissionMap {
  if (!raw) return {}
  try {
    return normalizeVerifiedPermissions(JSON.parse(raw))
  } catch {
    return {}
  }
}

function canonicalPermissionsKey(permissions: AuthPermissionMap): string {
  const entries = Object.entries(permissions)
    .map(([resource, actions]) => [resource, [...new Set(actions)].sort()] as const)
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify(entries)
}

const PRESET_SIGNATURES = new Map<string, AuthApiKeyPreset>(
  (Object.keys(AUTH_API_KEY_PRESETS) as AuthApiKeyPreset[]).map(preset => [
    canonicalPermissionsKey(AUTH_API_KEY_PRESETS[preset].permissions),
    preset,
  ]),
)

export function matchApiKeyPreset(permissions: AuthPermissionMap): AuthApiKeyPreset | null {
  return PRESET_SIGNATURES.get(canonicalPermissionsKey(permissions)) ?? null
}

export interface PublicAuthUser {
  id: string
  email: string
  name: string
  role: string
  banned: boolean
  emailVerified: boolean
  image: string | null
  createdAt: string | Date
  updatedAt: string | Date
}

export interface PublicAuthSession {
  id: string
  userId: string
  expiresAt: string | Date
  createdAt: string | Date
  updatedAt: string | Date
}

export function projectPublicUser(raw: unknown): PublicAuthUser | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const u = raw as Record<string, unknown>
  if (typeof u.id !== 'string' || typeof u.email !== 'string' || typeof u.name !== 'string') return null
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: typeof u.role === 'string' ? u.role : 'user',
    banned: Boolean(u.banned),
    emailVerified: Boolean(u.emailVerified),
    image: typeof u.image === 'string' ? u.image : null,
    createdAt: u.createdAt as string | Date,
    updatedAt: u.updatedAt as string | Date,
  }
}

export function projectPublicSession(raw: unknown): PublicAuthSession | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const s = raw as Record<string, unknown>
  if (typeof s.id !== 'string' || typeof s.userId !== 'string') return null
  return {
    id: s.id,
    userId: s.userId,
    expiresAt: s.expiresAt as string | Date,
    createdAt: s.createdAt as string | Date,
    updatedAt: s.updatedAt as string | Date,
  }
}

/**
 * Projects `/api/auth/**` JSON responses to UI-needed public fields only,
 * strictly excluding session `token`, `ipAddress`, `userAgent`, and any secret fields.
 */
export function projectAuthHttpBody(subpath: string, body: unknown): unknown {
  if (subpath === '/get-session') {
    if (body === null) return null
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null
    const record = body as Record<string, unknown>
    const session = projectPublicSession(record.session)
    const user = projectPublicUser(record.user)
    if (!session || !user) return null
    return { session, user }
  }
  if (subpath === '/sign-in/email') {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return body
    const record = body as Record<string, unknown>
    const user = projectPublicUser(record.user)
    return {
      redirect: Boolean(record.redirect),
      ...(typeof record.url === 'string' ? { url: record.url } : {}),
      ...(user ? { user } : {}),
    }
  }
  if (subpath === '/change-password') {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return body
    const record = body as Record<string, unknown>
    const user = projectPublicUser(record.user)
    return { ...(user ? { user } : {}) }
  }
  return body
}

export function verifySameOriginCsrf(input: {
  secFetchSite: string | null
  origin: string | null
  expectedOrigin: string
  trustedOrigins?: string[]
}): { ok: true } | { ok: false; reason: string } {
  if (input.secFetchSite) {
    const normalized = input.secFetchSite.trim().toLowerCase()
    if (normalized !== 'same-origin') {
      return { ok: false, reason: 'cross_site_fetch' }
    }
  }
  if (!input.origin) {
    return { ok: false, reason: 'missing_origin' }
  }
  let parsedOrigin: string
  try {
    parsedOrigin = new URL(input.origin).origin
  } catch {
    return { ok: false, reason: 'invalid_origin' }
  }
  const allowed = new Set<string>([input.expectedOrigin, ...(input.trustedOrigins ?? [])])
  if (!allowed.has(parsedOrigin)) {
    return { ok: false, reason: 'origin_mismatch' }
  }
  return { ok: true }
}

export function formatStructuredAuditActor(principal: AdminPrincipal): { type: 'user' | 'agent'; id: string } {
  if (principal.via === 'api_key' && principal.keyId) {
    return { type: 'agent', id: `admin:${principal.id}:key:${principal.keyId}` }
  }
  return { type: 'user', id: `admin:${principal.id}` }
}

export function formatTextAuditActor(principal: AdminPrincipal): string {
  if (principal.via === 'api_key' && principal.keyId) {
    return `admin:${principal.id}:key:${principal.keyId}`
  }
  return `admin:${principal.id}`
}
