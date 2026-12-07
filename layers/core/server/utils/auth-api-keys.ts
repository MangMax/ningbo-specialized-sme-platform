import { and, desc, eq } from 'drizzle-orm'
import { usePostgresAuthDb } from '../../../../db/postgresql/auth-client'
import { authApiKey } from '../../../../db/postgresql/auth-tables'
import {
  AUTH_API_KEY_PRESETS,
  clonePresetPermissions,
  isAuthApiKeyPreset,
  matchApiKeyPreset,
  parseStoredPermissions,
  type AuthApiKeyPreset,
  type AuthPermissionMap,
} from './auth-contract'

export interface PublicApiKeySummary {
  id: string
  name: string | null
  start: string | null
  prefix: string | null
  preset: AuthApiKeyPreset | null
  permissions: AuthPermissionMap
  expiresAt: string | null
  lastRequest: string | null
  enabled: boolean
  createdAt: string
}

export interface CreatedApiKeyResponse extends PublicApiKeySummary {
  key: string
}

export interface ApiKeyCreatorAuthLike {
  api: {
    createApiKey: (input: {
      body: {
        userId: string
        name: string
        prefix?: string
        expiresIn?: number | null
        permissions: AuthPermissionMap
      }
    }) => Promise<{
      id: string
      name: string | null
      key: string
      start: string | null
      prefix: string | null
      expiresAt: Date | string | null
      enabled: boolean
      createdAt: Date | string
    }>
  }
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString()
}

export async function listAdminApiKeys(ownerUserId: string): Promise<PublicApiKeySummary[]> {
  const db = usePostgresAuthDb()
  const rows = await db
    .select({
      id: authApiKey.id,
      name: authApiKey.name,
      start: authApiKey.start,
      prefix: authApiKey.prefix,
      permissions: authApiKey.permissions,
      expiresAt: authApiKey.expiresAt,
      lastRequest: authApiKey.lastRequest,
      enabled: authApiKey.enabled,
      createdAt: authApiKey.createdAt,
    })
    .from(authApiKey)
    .where(eq(authApiKey.referenceId, ownerUserId))
    .orderBy(desc(authApiKey.createdAt))

  return rows.map((row) => {
    const permissions = parseStoredPermissions(row.permissions)
    return {
      id: row.id,
      name: row.name,
      start: row.start,
      prefix: row.prefix,
      preset: matchApiKeyPreset(permissions),
      permissions,
      expiresAt: toIsoOrNull(row.expiresAt),
      lastRequest: toIsoOrNull(row.lastRequest),
      enabled: row.enabled,
      createdAt: row.createdAt.toISOString(),
    }
  })
}

const ALLOWED_CREATE_FIELDS = new Set(['name', 'preset', 'expiresInDays'])

export function parseCreateApiKeyInput(raw: unknown):
  | { ok: true; name: string; preset: AuthApiKeyPreset; expiresInSeconds: number | null }
  | { ok: false; message: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, message: 'JSON object required' }
  }
  const input = raw as Record<string, unknown>
  for (const key of Object.keys(input)) {
    if (!ALLOWED_CREATE_FIELDS.has(key)) {
      return { ok: false, message: `Unsupported field: ${key}` }
    }
  }
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name || name.length > 100 || /[\r\n]/.test(name)) {
    return { ok: false, message: 'Key name must be 1..100 characters without line breaks' }
  }
  if (!isAuthApiKeyPreset(input.preset)) {
    return { ok: false, message: 'Invalid API key preset' }
  }
  let expiresInSeconds: number | null = null
  if (input.expiresInDays !== undefined && input.expiresInDays !== null) {
    if (
      typeof input.expiresInDays !== 'number'
      || !Number.isInteger(input.expiresInDays)
      || input.expiresInDays < 1
      || input.expiresInDays > 3650
    ) {
      return { ok: false, message: 'expiresInDays must be an integer between 1 and 3650' }
    }
    expiresInSeconds = input.expiresInDays * 24 * 60 * 60
  }
  return { ok: true, name, preset: input.preset, expiresInSeconds }
}

/**
 * Server-side direct call to `auth.api.createApiKey` WITHOUT forwarding browser
 * `headers` or `request` (per `@better-auth/api-key` server-only property rules).
 */
export async function createAdminApiKey(
  auth: ApiKeyCreatorAuthLike,
  input: {
    userId: string
    name: string
    preset: AuthApiKeyPreset
    expiresInSeconds: number | null
  },
): Promise<CreatedApiKeyResponse> {
  const permissions = clonePresetPermissions(input.preset)
  const created = await auth.api.createApiKey({
    body: {
      userId: input.userId,
      name: input.name,
      prefix: AUTH_API_KEY_PRESETS[input.preset].prefix,
      ...(input.expiresInSeconds !== null ? { expiresIn: input.expiresInSeconds } : {}),
      permissions,
    },
  })
  return {
    id: created.id,
    name: created.name,
    key: created.key,
    start: created.start,
    prefix: created.prefix,
    preset: input.preset,
    permissions,
    expiresAt: toIsoOrNull(created.expiresAt),
    lastRequest: null,
    enabled: created.enabled,
    createdAt: toIsoOrNull(created.createdAt) ?? new Date().toISOString(),
  }
}

export async function revokeAdminApiKey(input: {
  keyId: string
  ownerUserId?: string
}): Promise<boolean> {
  const db = usePostgresAuthDb()
  const condition = input.ownerUserId
    ? and(eq(authApiKey.id, input.keyId), eq(authApiKey.referenceId, input.ownerUserId))
    : eq(authApiKey.id, input.keyId)
  const updated = await db
    .update(authApiKey)
    .set({ enabled: false, updatedAt: new Date() })
    .where(condition)
    .returning({ id: authApiKey.id })
  return updated.length > 0
}
