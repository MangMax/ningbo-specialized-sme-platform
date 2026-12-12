import { defaultKeyHasher } from '@better-auth/api-key'
import { hashPassword } from 'better-auth/crypto'
import type pg from 'pg'
import { AUTH_API_KEY_PRESETS, type AdminPrincipal, type AuthApiKeyPreset } from '../../layers/core/server/utils/auth-contract'

const SYNTHETIC_ADMIN_ID = 'fixture-admin-u1'
export const SYNTHETIC_ADMIN_EMAIL = 'fixture-admin@example.com'
export const SYNTHETIC_ADMIN_PASSWORD = 'FixtureAdminPass#2026'
const SYNTHETIC_KEY_ID = 'fixture-admin-k1'
export const fixtureKeyActor = { type: 'agent', id: `admin:${SYNTHETIC_ADMIN_ID}:key:${SYNTHETIC_KEY_ID}` } as const
export const fixtureKeyTextActor = `admin:${SYNTHETIC_ADMIN_ID}:key:${SYNTHETIC_KEY_ID}`
export const fixtureSessionActor = { type: 'user', id: `admin:${SYNTHETIC_ADMIN_ID}` } as const
export const fixtureSessionTextActor = `admin:${SYNTHETIC_ADMIN_ID}`

export const fixturePrincipal: AdminPrincipal = {
  type: 'admin',
  id: SYNTHETIC_ADMIN_ID,
  name: 'Fixture Admin',
  email: SYNTHETIC_ADMIN_EMAIL,
  via: 'api_key',
  keyId: SYNTHETIC_KEY_ID,
  permissions: AUTH_API_KEY_PRESETS.rest_automation.permissions,
}

export async function registerFixtureApiKey(
  pool: Pick<pg.Pool, 'query'>,
  input: { id: string; name: string; token: string; preset: AuthApiKeyPreset },
) {
  const keyHash = await defaultKeyHasher(input.token)
  const spec = AUTH_API_KEY_PRESETS[input.preset]
  const permissions = JSON.stringify(spec.permissions)
  await pool.query(
    `INSERT INTO business.auth_api_key (
       id, config_id, name, start, reference_id, prefix, key,
       enabled, rate_limit_enabled, rate_limit_time_window, rate_limit_max, request_count,
       created_at, updated_at, permissions
     )
     VALUES ($1, 'default', $2, $3, $4, $5, $6, true, false, 60000, 60000, 0, now(), now(), $7)
     ON CONFLICT (id) DO UPDATE SET key = EXCLUDED.key, enabled = true, permissions = EXCLUDED.permissions`,
    [input.id, input.name, input.token.slice(0, 6), SYNTHETIC_ADMIN_ID, spec.prefix, keyHash, permissions],
  )
}

let syntheticPasswordHash: Promise<string> | undefined

export async function registerFixtureAdmin(pool: Pick<pg.Pool, 'query'>, token: string) {
  const passwordHash = await (syntheticPasswordHash ??= hashPassword(SYNTHETIC_ADMIN_PASSWORD))
  const keyHash = await defaultKeyHasher(token)
  const permissions = JSON.stringify(AUTH_API_KEY_PRESETS.rest_automation.permissions)
  await pool.query(
    `INSERT INTO business.auth_user (id, name, email, email_verified, created_at, updated_at, role, banned)
     VALUES ($1, 'Fixture Admin', $2, true, now(), now(), 'admin', false)
     ON CONFLICT (id) DO NOTHING`,
    [SYNTHETIC_ADMIN_ID, SYNTHETIC_ADMIN_EMAIL],
  )
  await pool.query(
    `INSERT INTO business.auth_account (id, account_id, provider_id, user_id, password, created_at, updated_at)
     VALUES ('fixture-admin-a1', $1, 'credential', $1, $2, now(), now())
     ON CONFLICT (id) DO NOTHING`,
    [SYNTHETIC_ADMIN_ID, passwordHash],
  )
  await pool.query(
    `INSERT INTO business.auth_api_key (
       id, config_id, name, start, reference_id, prefix, key,
       enabled, rate_limit_enabled, rate_limit_time_window, rate_limit_max, request_count,
       created_at, updated_at, permissions
     )
     VALUES ($1, 'default', 'fixture-rest-automation', $2, $3, 'nbrest_', $4, true, false, 60000, 60000, 0, now(), now(), $5)
     ON CONFLICT (id) DO UPDATE SET key = EXCLUDED.key, enabled = true, permissions = EXCLUDED.permissions`,
    [SYNTHETIC_KEY_ID, token.slice(0, 6), SYNTHETIC_ADMIN_ID, keyHash, permissions],
  )
}

export async function signInFixtureAdmin(baseUrl: string) {
  const response = await fetch(baseUrl + '/api/auth/sign-in/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: baseUrl },
    body: JSON.stringify({ email: SYNTHETIC_ADMIN_EMAIL, password: SYNTHETIC_ADMIN_PASSWORD }),
  })
  if (response.status !== 200) throw new Error(`Fixture admin sign-in failed: HTTP ${response.status}`)
  const cookie = response.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  if (!/(?:^|; )(?:__Secure-)?better-auth\.session_token=[^;]+/.test(cookie)) {
    throw new Error('Fixture admin sign-in returned no session cookie')
  }
  return { cookie, headers: { cookie, origin: baseUrl, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' } }
}

export async function issueFixtureApiKey(
  baseUrl: string,
  preset: AuthApiKeyPreset,
  name = `fixture-${preset}`,
  session?: Awaited<ReturnType<typeof signInFixtureAdmin>>,
): Promise<{ id: string; key: string }> {
  const auth = session ?? await signInFixtureAdmin(baseUrl)
  const response = await fetch(baseUrl + '/api/settings/api-keys', {
    method: 'POST',
    headers: auth.headers,
    body: JSON.stringify({ name, preset }),
  })
  if (response.status !== 201) {
    throw new Error(`Fixture API key issue (${preset}) failed: HTTP ${response.status} ${await response.text()}`)
  }
  const body = await response.json() as { id: string; key: string }
  return { id: body.id, key: body.key }
}
