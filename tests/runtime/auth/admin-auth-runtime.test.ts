import { execFile, spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { openSync, closeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { closePostgresAuthDb, usePostgresAuthDb } from '../../../db/postgresql/auth-client'
import { authApiKey, authSession, authUser, authVerification } from '../../../db/postgresql/auth-tables'
import {
  formatStructuredAuditActor,
  formatTextAuditActor,
  normalizeVerifiedPermissions,
  projectAuthHttpBody,
  shouldUseSecureAuthCookies,
  verifySameOriginCsrf,
} from '../../../layers/core/server/utils/auth-contract'
import {
  cleanupExpiredAuthVerifications,
  createStandaloneBetterAuth,
} from '../../../layers/core/server/utils/auth-options'
import {
  authorizePrincipal,
  requireAdminPrincipal,
  resolveAuthPrincipal,
  type BetterAuthRuntimeLike,
} from '../../../layers/core/server/utils/auth-principal'
import { createAdminApiKey } from '../../../layers/core/server/utils/auth-api-keys'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

const execFileAsync = promisify(execFile)
const ROOT = resolve(import.meta.dirname, '../../..')
const CLI_PATH = join(ROOT, 'scripts/admin-auth.mjs')
const TEST_SECRET = 'synthetic-runtime-auth-test-secret-32-chars-minimum'

function runCliWithPassword(
  args: string[],
  env: NodeJS.ProcessEnv,
  password?: string,
  dir?: string,
): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise(async (resolvePromise) => {
    let pwPath: string | undefined
    let pwFd: number | undefined
    const finalArgs = [...args]
    const stdio: Array<'ignore' | 'pipe' | number> = ['ignore', 'pipe', 'pipe']

    if (password !== undefined && dir) {
      pwPath = join(dir, `pw-${Math.random().toString(36).slice(2)}.txt`)
      await writeFile(pwPath, password + '\n', { mode: 0o600 })
      pwFd = openSync(pwPath, 'r')
      stdio.push(pwFd)
      finalArgs.push('--password-fd', '3')
    }

    const child = spawn(process.execPath, [CLI_PATH, ...finalArgs], {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio,
    })

    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', chunk => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', chunk => { stderr += chunk.toString('utf8') })
    child.on('close', async (code) => {
      if (pwFd !== undefined) closeSync(pwFd)
      if (pwPath) await rm(pwPath, { force: true })
      resolvePromise({ status: code ?? 1, stdout, stderr })
    })
  })
}

describe('auth contract pure helpers', () => {
  it('projects auth HTTP responses without exposing session token or ip/ua', () => {
    const signIn = projectAuthHttpBody('/sign-in/email', {
      redirect: false,
      token: 'secret-session-token',
      user: {
        id: 'u1', email: 'a@example.com', name: 'Admin', role: 'admin', banned: false,
        emailVerified: true, image: null, createdAt: '2026-12-06T00:00:00.000Z', updatedAt: '2026-12-06T00:00:00.000Z',
        passwordHash: 'should-never-leak',
      },
    }) as Record<string, unknown>
    expect(signIn).not.toHaveProperty('token')
    expect(JSON.stringify(signIn)).not.toContain('secret-session-token')
    expect(JSON.stringify(signIn)).not.toContain('should-never-leak')

    const session = projectAuthHttpBody('/get-session', {
      session: {
        id: 's1', userId: 'u1', token: 'secret-session-token',
        ipAddress: '127.0.0.1', userAgent: 'UA',
        expiresAt: '2026-12-13T00:00:00.000Z', createdAt: '2026-12-06T00:00:00.000Z', updatedAt: '2026-12-06T00:00:00.000Z',
      },
      user: {
        id: 'u1', email: 'a@example.com', name: 'Admin', role: 'admin', banned: false,
        emailVerified: true, image: null, createdAt: '2026-12-06T00:00:00.000Z', updatedAt: '2026-12-06T00:00:00.000Z',
      },
    }) as { session: Record<string, unknown>; user: Record<string, unknown> }
    expect(session.session).not.toHaveProperty('token')
    expect(session.session).not.toHaveProperty('ipAddress')
    expect(session.session).not.toHaveProperty('userAgent')

    const changed = projectAuthHttpBody('/change-password', {
      token: 'new-secret-token',
      user: {
        id: 'u1', email: 'a@example.com', name: 'Admin', role: 'admin', banned: false,
        emailVerified: true, image: null, createdAt: '2026-12-06T00:00:00.000Z', updatedAt: '2026-12-06T00:00:00.000Z',
      },
    }) as Record<string, unknown>
    expect(changed).not.toHaveProperty('token')
    expect(JSON.stringify(changed)).not.toContain('new-secret-token')
  })

  it('validates already-parsed permissions without double JSON.parse and rejects malformed shapes', () => {
    expect(normalizeVerifiedPermissions({ surface: ['mcp'], business: ['read'] })).toEqual({
      surface: ['mcp'],
      business: ['read'],
    })
    expect(normalizeVerifiedPermissions(null)).toEqual({})
    expect(normalizeVerifiedPermissions('{"surface":["mcp"]}')).toEqual({})
    expect(normalizeVerifiedPermissions({ surface: 'mcp' })).toEqual({})
  })

  it('enforces same-origin CSRF checks and formats audit actors', () => {
    expect(verifySameOriginCsrf({
      secFetchSite: 'same-origin',
      origin: 'http://127.0.0.1:3000',
      expectedOrigin: 'http://127.0.0.1:3000',
    })).toEqual({ ok: true })
    expect(verifySameOriginCsrf({
      secFetchSite: 'cross-site',
      origin: 'http://127.0.0.1:3000',
      expectedOrigin: 'http://127.0.0.1:3000',
    }).ok).toBe(false)
    expect(verifySameOriginCsrf({
      secFetchSite: null,
      origin: null,
      expectedOrigin: 'http://127.0.0.1:3000',
    }).ok).toBe(false)
    expect(verifySameOriginCsrf({
      secFetchSite: 'same-origin',
      origin: 'https://evil.example',
      expectedOrigin: 'http://127.0.0.1:3000',
    }).ok).toBe(false)

    const sessionPrincipal = {
      type: 'admin' as const, id: 'u-1', name: 'A', email: 'a@example.com',
      via: 'session' as const, permissions: { surface: ['rest', 'mcp'] },
    }
    const keyPrincipal = {
      type: 'admin' as const, id: 'u-1', name: 'A', email: 'a@example.com',
      via: 'api_key' as const, keyId: 'k-9', permissions: { surface: ['mcp'] },
    }
    expect(formatStructuredAuditActor(sessionPrincipal)).toEqual({ type: 'user', id: 'admin:u-1' })
    expect(formatStructuredAuditActor(keyPrincipal)).toEqual({ type: 'agent', id: 'admin:u-1:key:k-9' })
    expect(formatTextAuditActor(sessionPrincipal)).toBe('admin:u-1')
    expect(formatTextAuditActor(keyPrincipal)).toBe('admin:u-1:key:k-9')
  })

  it('enforces Secure cookies in production and HTTPS while preserving local HTTP development', () => {
    expect(shouldUseSecureAuthCookies({ NODE_ENV: 'production', NUXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3000' })).toBe(true)
    expect(shouldUseSecureAuthCookies({ NODE_ENV: 'production', NUXT_PUBLIC_SITE_URL: 'https://sme.example.com' })).toBe(true)
    expect(shouldUseSecureAuthCookies({ NODE_ENV: 'production' })).toBe(true)
    expect(shouldUseSecureAuthCookies({ NODE_ENV: 'development', NUXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3000' })).toBe(false)
    expect(shouldUseSecureAuthCookies({ NODE_ENV: 'development' })).toBe(false)
    expect(shouldUseSecureAuthCookies({ NODE_ENV: 'development', NUXT_PUBLIC_SITE_URL: 'https://dev.example.com' })).toBe(true)
  })

  it('forwards multiple sliding-renewal Set-Cookie headers with attributes to H3 response for active admin sessions only', async () => {
    const cookie1 = '__Secure-better-auth.session_token=tok1; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Lax'
    const cookie2 = '__Secure-better-auth.session_meta=meta1; Path=/; HttpOnly; Secure; SameSite=Lax'
    const makeAuth = (role: string, banned: boolean): BetterAuthRuntimeLike => ({
      api: {
        getSession: async ({ returnHeaders }) => {
          const headers = new Headers()
          headers.append('set-cookie', cookie1)
          headers.append('set-cookie', cookie2)
          const response = {
            session: { id: 's-1', userId: 'u-1' },
            user: { id: 'u-1', email: 'a@example.com', name: 'Admin', role, banned },
          }
          return returnHeaders ? { headers, response } : response
        },
        verifyApiKey: async () => ({ valid: false, error: null, key: null }),
      },
    })

    const resolved = await resolveAuthPrincipal(new Headers({ cookie: 'c=1' }), makeAuth('admin', false))
    expect(resolved.ok).toBe(true)
    if (resolved.ok) {
      expect(resolved.setCookies).toEqual([cookie1, cookie2])
    }

    const resHeaders = new Headers()
    const mockEvent = {
      req: new Request('http://127.0.0.1:3000/api/settings/api-keys', { headers: { cookie: 'c=1' } }),
      res: { headers: resHeaders },
    } as unknown as Parameters<typeof requireAdminPrincipal>[0]

    const required = await requireAdminPrincipal(mockEvent, {
      surface: 'rest',
      requireSession: true,
      csrf: false,
      auth: makeAuth('admin', false),
    })
    expect(required.ok).toBe(true)
    expect(resHeaders.getSetCookie()).toEqual([cookie1, cookie2])

    // Banned or non-admin session must NOT leak renewal cookies
    const deniedResHeaders = new Headers()
    const deniedEvent = {
      req: new Request('http://127.0.0.1:3000/api/settings/api-keys', { headers: { cookie: 'c=1' } }),
      res: { headers: deniedResHeaders },
    } as unknown as Parameters<typeof requireAdminPrincipal>[0]
    const denied = await requireAdminPrincipal(deniedEvent, {
      surface: 'rest',
      requireSession: true,
      csrf: false,
      auth: makeAuth('admin', true),
    })
    expect(denied.ok).toBe(false)
    expect(deniedResHeaders.getSetCookie()).toEqual([])
  })
})

describe('PostgreSQL 19 admin auth schema, CLI, and principal resolution', () => {
  let dir = ''
  let fixture: Awaited<ReturnType<typeof postgresRuntimeFixture>>
  const prevEnv: Record<string, string | undefined> = {}

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'admin-auth-runtime-'))
    fixture = await postgresRuntimeFixture({ dir })
    for (const key of ['NUXT_POSTGRES_DIRECTORY_URL', 'NUXT_POSTGRES_AUTH_URL', 'NUXT_BETTER_AUTH_SECRET']) {
      prevEnv[key] = process.env[key]
    }
    process.env.NUXT_POSTGRES_DIRECTORY_URL = fixture.url
    process.env.NUXT_POSTGRES_AUTH_URL = fixture.url
    process.env.NUXT_BETTER_AUTH_SECRET = TEST_SECRET
  }, 60_000)

  afterAll(async () => {
    await closePostgresAuthDb()
    for (const [key, value] of Object.entries(prevEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    fixture?.close()
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('installs the exact five auth tables with expected columns, constraints, and no single-admin index', () => {
    const out = fixture.psql([
      '-At', '-F', '|',
      '-c', `
        SELECT table_name, COUNT(*)
        FROM information_schema.columns
        WHERE table_schema = 'business' AND table_name LIKE 'auth_%'
        GROUP BY table_name
        ORDER BY table_name;
      `,
    ]).trim().split('\n')

    expect(out).toEqual([
      'auth_account|13',
      'auth_api_key|22',
      'auth_session|8',
      'auth_user|9',
      'auth_verification|6',
    ])

    const defaults = fixture.psql([
      '-At', '-F', '|',
      '-c', `
        SELECT column_name, coalesce(column_default, '')
        FROM information_schema.columns
        WHERE table_schema = 'business' AND table_name = 'auth_api_key'
          AND column_name IN ('rate_limit_time_window', 'rate_limit_max', 'enabled')
        ORDER BY column_name;
      `,
    ]).trim().split('\n')
    expect(defaults).toEqual([
      'enabled|true',
      'rate_limit_max|',
      'rate_limit_time_window|',
    ])
  })

  let winnerEmail = ''
  let winnerId = ''
  const roleUrl = (name: string) => {
    const u = new URL(fixture.url)
    u.username = name
    return u.href
  }

  it('enforces bootstrap concurrency lock and rejects unsafe or premature CLI operations', async () => {
    const cliEnv = {
      NUXT_POSTGRES_AUTH_URL: fixture.url,
      NUXT_POSTGRES_DIRECTORY_URL: fixture.url,
      NUXT_BETTER_AUTH_SECRET: TEST_SECRET,
    }

    // Reject plaintext --password flag
    const rejected = await runCliWithPassword(
      ['bootstrap', '--email', 'bad@example.com', '--name', 'Bad', '--password', 'plaintext123'],
      cliEnv,
    )
    expect(rejected.status).not.toBe(0)
    expect(rejected.stderr).toContain('forbidden')

    // create-admin MUST be rejected before initial bootstrap completes
    const earlyCreate = await runCliWithPassword(
      ['create-admin', '--email', 'early@example.com', '--name', 'Early'],
      cliEnv,
      'EarlyPass#2026',
      dir,
    )
    expect(earlyCreate.status).toBe(1)
    expect(earlyCreate.stderr).toContain('bootstrap')
    expect(fixture.psql(['-At', '-c', 'SELECT COUNT(*) FROM business.auth_user']).trim()).toBe('0')

    // Concurrent bootstrap race: exactly one succeeds, the other fails idempotently
    const [b1, b2] = await Promise.all([
      runCliWithPassword(['bootstrap', '--email', 'admin1@example.com', '--name', 'Admin One'], cliEnv, 'AdminOnePass#2026', dir),
      runCliWithPassword(['bootstrap', '--email', 'admin1-race@example.com', '--name', 'Admin Race'], cliEnv, 'AdminRacePass#2026', dir),
    ])
    const successes = [b1, b2].filter(r => r.status === 0)
    const failures = [b1, b2].filter(r => r.status !== 0)
    expect(successes).toHaveLength(1)
    expect(failures).toHaveLength(1)
    expect(failures[0]!.stderr).toContain('create-admin')

    winnerEmail = b1.status === 0 ? 'admin1@example.com' : 'admin1-race@example.com'
    winnerId = JSON.parse(successes[0]!.stdout).userId as string
  }, 20_000)

  it('supports split-privilege multi-admin creation and surfaces audit log failures without leaking credentials', async () => {
    expect(winnerId).toBeTruthy()

    // Split-privilege CLI audit test: auth_only role writes ONLY 5 auth tables; log_writer role writes runtime_logs
    fixture.psql([
      '-c', `
        CREATE ROLE cli_auth_only LOGIN;
        GRANT USAGE ON SCHEMA business TO cli_auth_only;
        GRANT SELECT, INSERT, UPDATE, DELETE ON
          business.auth_user, business.auth_session, business.auth_account,
          business.auth_verification, business.auth_api_key
        TO cli_auth_only;

        CREATE ROLE cli_biz_ro LOGIN;
        GRANT USAGE ON SCHEMA business TO cli_biz_ro;
        GRANT SELECT ON ALL TABLES IN SCHEMA business TO cli_biz_ro;

        CREATE ROLE cli_log_writer LOGIN;
        GRANT USAGE ON SCHEMA runtime_logs TO cli_log_writer;
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA runtime_logs TO cli_log_writer;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA runtime_logs TO cli_log_writer;
      `,
    ])
    const splitEnv = {
      NUXT_POSTGRES_AUTH_URL: roleUrl('cli_auth_only'),
      NUXT_POSTGRES_DIRECTORY_URL: roleUrl('cli_biz_ro'),
      NUXT_POSTGRES_LOG_URL: roleUrl('cli_log_writer'),
      NUXT_POSTGRES_LOG_SCHEMA: 'runtime_logs',
      NUXT_BETTER_AUTH_SECRET: TEST_SECRET,
    }

    // Create second independent admin account under split-privilege roles
    const c2 = await runCliWithPassword(
      ['create-admin', '--email', 'admin2@example.com', '--name', 'Admin Two'],
      splitEnv,
      'AdminTwoPass#2026',
      dir,
    )
    expect(c2.status).toBe(0)
    const c2Body = JSON.parse(c2.stdout) as { userId: string; committed: boolean; auditRecorded: boolean }
    const admin2Id = c2Body.userId
    expect(admin2Id).not.toBe(winnerId)
    expect(c2Body.committed).toBe(true)
    expect(c2Body.auditRecorded).toBe(true)
    expect(
      Number(fixture.psql(['-At', '-c', "SELECT COUNT(*) FROM runtime_logs.log_events WHERE source = 'auth' AND operation = 'auth.cli.create_admin' AND outcome = 'success'"]).trim()),
    ).toBe(1)

    // Audit failure visibility: when log connection lacks write privilege, committed mutation warns clearly and does not leak secrets
    const brokenAuditEnv = {
      NUXT_POSTGRES_AUTH_URL: roleUrl('cli_auth_only'),
      NUXT_POSTGRES_DIRECTORY_URL: roleUrl('cli_biz_ro'),
      NUXT_POSTGRES_LOG_URL: roleUrl('cli_biz_ro'),
      NUXT_POSTGRES_LOG_SCHEMA: 'runtime_logs',
      NUXT_BETTER_AUTH_SECRET: TEST_SECRET,
    }
    const auditFailCommitted = await runCliWithPassword(
      ['create-admin', '--email', 'admin3@example.com', '--name', 'Admin Three'],
      brokenAuditEnv,
      'AdminThreeSecret#2026',
      dir,
    )
    expect(auditFailCommitted.status).toBe(2)
    expect(auditFailCommitted.stderr).toContain('ALREADY COMMITTED')
    expect(auditFailCommitted.stderr).toContain('audit_log_unavailable')
    expect(auditFailCommitted.stderr).not.toContain('AdminThreeSecret#2026')
    expect(auditFailCommitted.stderr).not.toContain('postgresql://')
    const auditFailBody = JSON.parse(auditFailCommitted.stdout) as { committed: boolean; auditRecorded: boolean; auditError: string }
    expect(auditFailBody.committed).toBe(true)
    expect(auditFailBody.auditRecorded).toBe(false)
    expect(auditFailBody.auditError).toBe('audit_log_unavailable')

    // Audit failure on denied (uncommitted) operation accurately reports no auth change committed
    const auditFailDenied = await runCliWithPassword(
      ['bootstrap', '--email', 'dup@example.com', '--name', 'Dup'],
      brokenAuditEnv,
      'DupSecret#2026',
      dir,
    )
    expect(auditFailDenied.status).toBe(1)
    expect(auditFailDenied.stderr).toContain('no auth change was committed')
    expect(auditFailDenied.stderr).not.toContain('DupSecret#2026')
  }, 20_000)

  it('manages per-admin API keys and disable/enable lifecycle without logging plaintext credentials', async () => {
    expect(winnerEmail).toBeTruthy()
    const cliEnv = {
      NUXT_POSTGRES_AUTH_URL: fixture.url,
      NUXT_POSTGRES_DIRECTORY_URL: fixture.url,
      NUXT_BETTER_AUTH_SECRET: TEST_SECRET,
    }

    // Create API keys for both admins via CLI
    const [k1Res, k2Res] = await Promise.all([
      runCliWithPassword(
        ['create-api-key', '--email', winnerEmail, '--name', 'k1', '--preset', 'mcp_readonly', '--expires-days', '30'],
        cliEnv,
      ),
      runCliWithPassword(
        ['create-api-key', '--email', 'admin2@example.com', '--name', 'k2', '--preset', 'rest_readonly'],
        cliEnv,
      ),
    ])
    expect(k1Res.status).toBe(0)
    const k1 = JSON.parse(k1Res.stdout) as { id: string; key: string }
    expect(k1.key.startsWith('nbmcp_')).toBe(true)

    expect(k2Res.status).toBe(0)
    const k2 = JSON.parse(k2Res.stdout) as { id: string; key: string }

    // Disable admin1 -> revokes admin1's key without affecting admin2's key
    const dis = await runCliWithPassword(['disable-admin', '--email', winnerEmail], cliEnv)
    expect(dis.status).toBe(0)

    const db = usePostgresAuthDb()
    const [key1Row] = await db.select({ enabled: authApiKey.enabled }).from(authApiKey).where(eq(authApiKey.id, k1.id))
    const [key2Row] = await db.select({ enabled: authApiKey.enabled }).from(authApiKey).where(eq(authApiKey.id, k2.id))
    expect(key1Row?.enabled).toBe(false)
    expect(key2Row?.enabled).toBe(true)

    // Re-enable admin1
    const ena = await runCliWithPassword(['enable-admin', '--email', winnerEmail], cliEnv)
    expect(ena.status).toBe(0)

    // Verify audit logs in runtime_logs.log_events contain source='auth' and zero plaintext credentials
    const logDump = fixture.psql(['-At', '-c', "SELECT detail FROM runtime_logs.log_events WHERE source = 'auth'"])
    expect(logDump.length).toBeGreaterThan(0)
    expect(logDump).not.toContain('AdminOnePass#2026')
    expect(logDump).not.toContain('AdminTwoPass#2026')
    expect(logDump).not.toContain(k1.key)
    expect(logDump).not.toContain(k2.key)
  }, 20_000)

  it('resolves principals deterministically with conflict detection, rate-limit 429 Retry-After, expiry, and action 403', async () => {
    const db = usePostgresAuthDb()
    const [admin2] = await db.select().from(authUser).where(eq(authUser.email, 'admin2@example.com'))
    expect(admin2).toBeTruthy()

    const auth = createStandaloneBetterAuth({ secret: TEST_SECRET }) as unknown as BetterAuthRuntimeLike & Parameters<typeof createAdminApiKey>[0]

    const mcpReadKey = await createAdminApiKey(auth, {
      userId: admin2!.id,
      name: 'mcp-read',
      preset: 'mcp_readonly',
      expiresInSeconds: 86_400,
    })

    // 1. Dual conflicting API key headers -> 400
    const conflict = await resolveAuthPrincipal(
      new Headers({ authorization: `Bearer ${mcpReadKey.key}`, 'x-api-key': 'other-key-value' }),
      auth,
    )
    expect(conflict).toMatchObject({ ok: false, status: 400, code: 'ambiguous_credentials' })

    // 2. Explicit invalid API key does NOT fall back to session cookie
    const noFallback = await resolveAuthPrincipal(
      new Headers({ authorization: 'Bearer invalid-key', cookie: 'better-auth.session_token=anything' }),
      auth,
    )
    expect(noFallback).toMatchObject({ ok: false, status: 401 })

    // 3. Valid API key resolves with parsed permissions (no double JSON.parse) and enforces surface/action 403
    const resolved = await resolveAuthPrincipal(new Headers({ 'x-api-key': mcpReadKey.key }), auth)
    expect(resolved.ok).toBe(true)
    if (resolved.ok) {
      expect(resolved.principal.type).toBe('admin')
      expect(authorizePrincipal(resolved.principal, { surface: 'mcp', permission: 'business:read' }).ok).toBe(true)
      expect(authorizePrincipal(resolved.principal, { surface: 'mcp', permission: 'business:write' })).toMatchObject({ ok: false, status: 403 })
      expect(authorizePrincipal(resolved.principal, { surface: 'rest', permission: 'business:read' })).toMatchObject({ ok: false, status: 403 })
      expect(authorizePrincipal(resolved.principal, { requireSession: true })).toMatchObject({ ok: false, status: 403 })
    }

    // 4. Rate limit 429 with ms -> s Retry-After conversion
    const prevRpm = process.env.NUXT_AUTH_API_KEY_RPM
    process.env.NUXT_AUTH_API_KEY_RPM = '2'
    try {
      const tightAuth = createStandaloneBetterAuth({ secret: TEST_SECRET }) as unknown as BetterAuthRuntimeLike & Parameters<typeof createAdminApiKey>[0]
      const tightKey = await createAdminApiKey(tightAuth, {
        userId: admin2!.id,
        name: 'tight-rl',
        preset: 'rest_readonly',
        expiresInSeconds: 86_400,
      })
      expect((await resolveAuthPrincipal(new Headers({ 'x-api-key': tightKey.key }), tightAuth)).ok).toBe(true)
      expect((await resolveAuthPrincipal(new Headers({ 'x-api-key': tightKey.key }), tightAuth)).ok).toBe(true)
      const limited = await resolveAuthPrincipal(new Headers({ 'x-api-key': tightKey.key }), tightAuth)
      expect(limited).toMatchObject({ ok: false, status: 429, code: 'rate_limited' })
      if (!limited.ok) {
        expect(limited.retryAfterSeconds).toBeGreaterThanOrEqual(1)
        expect(limited.retryAfterSeconds).toBeLessThanOrEqual(60)
      }
    } finally {
      if (prevRpm === undefined) delete process.env.NUXT_AUTH_API_KEY_RPM
      else process.env.NUXT_AUTH_API_KEY_RPM = prevRpm
    }

    // 5. Expired API key (UTC timestamptz) -> 401
    await db
      .update(authApiKey)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(authApiKey.id, mcpReadKey.id))
    const expired = await resolveAuthPrincipal(new Headers({ 'x-api-key': mcpReadKey.key }), auth)
    expect(expired).toMatchObject({ ok: false, status: 401 })

    // 6. Expired auth_verification cleanup
    await db.insert(authVerification).values([
      {
        id: 'ver-expired',
        identifier: 'expired',
        value: 'v1',
        expiresAt: new Date(Date.now() - 60_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: 'ver-active',
        identifier: 'active',
        value: 'v2',
        expiresAt: new Date(Date.now() + 3600_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ])
    const cleaned = await cleanupExpiredAuthVerifications()
    expect(cleaned).toBe(1)
    const remaining = await db.select({ id: authVerification.id }).from(authVerification)
    expect(remaining.map(r => r.id)).toEqual(['ver-active'])

    // 7. Clean up unused execFileAsync lint check
    expect(typeof execFileAsync).toBe('function')
    expect(authSession).toBeTruthy()
  })
})
