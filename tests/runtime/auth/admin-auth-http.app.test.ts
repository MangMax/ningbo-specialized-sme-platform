import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { openSync, closeSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { hashPassword } from 'better-auth/crypto'
import { expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { reserveLoopbackPort, spawnCompiledApp, stopOwnedChild, waitForHttp } from '../../support/owned-process.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')
const CLI_PATH = join(ROOT, 'scripts/admin-auth.mjs')
const AUTH_SECRET = 'synthetic-app-auth-test-secret-must-be-at-least-32-chars'

function runCli(args: string[], env: NodeJS.ProcessEnv, password?: string, dir?: string): Promise<{ status: number; stdout: string; stderr: string }> {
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

function cookiePairFromSetCookies(setCookies: string[]): string {
  return setCookies.map(c => c.split(';', 1)[0]!).join('; ')
}

async function startBuiltServer(options: {
  dir: string
  directoryUrl: string
  authUrl: string
  readOnly?: boolean
}) {
  const port = await reserveLoopbackPort()
  const baseUrl = `http://127.0.0.1:${port}`
  let output = ''
  const child = spawnCompiledApp(port, {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      NUXT_PUBLIC_SITE_URL: baseUrl,
      NUXT_BETTER_AUTH_SECRET: AUTH_SECRET,
      NUXT_POSTGRES_DIRECTORY_URL: options.directoryUrl,
      NUXT_POSTGRES_AUTH_URL: options.authUrl,
      NUXT_POSTGRES_LOG_URL: options.directoryUrl,
      NUXT_POSTGRES_LOG_SCHEMA: 'runtime_logs',
      NUXT_DB_READONLY: options.readOnly ? '1' : '0',
      NUXT_FILES_DIR: join(options.dir, 'files'),
      NUXT_INCOMING_DIR: join(options.dir, 'incoming'),
      NUXT_ROSTER_EXPORT_DIR: join(options.dir, 'exports'),
    },
  })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { output = (output + chunk.toString('utf8')).slice(-12000) })
  }
  try {
    await waitForHttp(`${baseUrl}/api/auth/ok`, { timeoutMs: 30_000, child })
  } catch (error) {
    await stopOwnedChild(child)
    throw new Error(`Built server failed to start: ${String(error)}\n${output}`, { cause: error })
  }
  return {
    baseUrl,
    stop: () => stopOwnedChild(child),
  }
}

it('enforces auth allowlist, public projection with Set-Cookie, renewal, password-change revocation, API key isolation, and read-only deployment', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'admin-auth-http-'))
  const fixture = await postgresRuntimeFixture({ dir })
  const cliEnv = {
    NUXT_POSTGRES_DIRECTORY_URL: fixture.url,
    NUXT_POSTGRES_AUTH_URL: fixture.url,
    NUXT_BETTER_AUTH_SECRET: AUTH_SECRET,
  }

  let server: Awaited<ReturnType<typeof startBuiltServer>> | undefined
  let roServer: Awaited<ReturnType<typeof startBuiltServer>> | undefined

  try {
    // Provision two admin accounts via CLI
    expect((await runCli(['bootstrap', '--email', 'alice@example.com', '--name', 'Alice'], cliEnv, 'AlicePass#2026', dir)).status).toBe(0)
    expect((await runCli(['create-admin', '--email', 'bob@example.com', '--name', 'Bob'], cliEnv, 'BobPass#2026', dir)).status).toBe(0)

    // Insert a regular non-admin user (role='user') and a banned admin directly into PG19
    const userHash = await hashPassword('RegularPass#2026')
    const bannedHash = await hashPassword('BannedPass#2026')
    fixture.psql([
      '-c', `
        INSERT INTO business.auth_user (id, name, email, email_verified, created_at, updated_at, role, banned)
        VALUES
          ('regular-u1', 'Regular', 'regular@example.com', true, now(), now(), 'user', false),
          ('banned-u1', 'Banned', 'banned@example.com', true, now(), now(), 'admin', true);
        INSERT INTO business.auth_account (id, account_id, provider_id, user_id, password, created_at, updated_at)
        VALUES
          ('regular-a1', 'regular-u1', 'credential', 'regular-u1', '${userHash.replaceAll("'", "''")}', now(), now()),
          ('banned-a1', 'banned-u1', 'credential', 'banned-u1', '${bannedHash.replaceAll("'", "''")}', now(), now());
      `,
    ])

    server = await startBuiltServer({ dir, directoryUrl: fixture.url, authUrl: fixture.url, readOnly: false })
    const origin = server.baseUrl

    // 1. Allowlist & production devtools absence
    expect((await fetch(`${origin}/api/auth/ok`)).status).toBe(200)
    for (const [method, path] of [
      ['POST', '/api/auth/sign-up/email'],
      ['POST', '/api/auth/api-key/create'],
      ['GET', '/api/auth/api-key/list'],
      ['POST', '/api/auth/update-user'],
      ['GET', '/api/auth/list-sessions'],
      ['GET', '/api/auth/admin/list-users'],
      ['GET', '/api/_better-auth/config'],
      ['GET', '/api/_better-auth/sessions'],
      ['GET', '/__better-auth-devtools'],
    ] as const) {
      const res = await fetch(`${origin}${path}`, {
        method,
        headers: method === 'POST' ? { 'content-type': 'application/json', origin } : undefined,
        body: method === 'POST' ? '{}' : undefined,
      })
      expect(res.status, `${method} ${path}`).toBe(404)
    }

    // 2. Non-admin & banned admin rejected before creating any session
    for (const [email, password] of [
      ['regular@example.com', 'RegularPass#2026'],
      ['banned@example.com', 'BannedPass#2026'],
      ['alice@example.com', 'WrongPassword#999'],
    ] as const) {
      const res = await fetch(`${origin}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ email, password }),
      })
      expect(res.status, email).toBe(401)
      expect(res.headers.getSetCookie()).toHaveLength(0)
    }
    expect(fixture.psql(['-At', '-c', 'SELECT COUNT(*) FROM business.auth_session']).trim()).toBe('0')

    // 3. Valid admin login: raw HTTP response projection + preserved Set-Cookie attributes
    const loginA = await fetch(`${origin}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ email: 'alice@example.com', password: 'AlicePass#2026' }),
    })
    expect(loginA.status).toBe(200)
    expect(loginA.headers.get('cache-control')).toBe('no-store')
    const cookiesA = loginA.headers.getSetCookie()
    expect(cookiesA.length).toBeGreaterThanOrEqual(1)
    expect(cookiesA[0]!.toLowerCase()).toContain('httponly')
    expect(cookiesA[0]!.toLowerCase()).toContain('secure')
    expect(cookiesA[0]!.toLowerCase()).toContain('samesite=lax')
    expect(cookiesA[0]!.toLowerCase()).toContain('path=/')
    const loginABody = await loginA.json() as Record<string, unknown>
    expect(loginABody).not.toHaveProperty('token')
    expect((loginABody.user as Record<string, unknown>).email).toBe('alice@example.com')
    const cookieA = cookiePairFromSetCookies(cookiesA)

    // 4. Cookie-based GET /api/auth/get-session: projected public fields, no token/ip/ua
    const sessA = await fetch(`${origin}/api/auth/get-session`, {
      headers: { cookie: cookieA },
    })
    expect(sessA.status).toBe(200)
    expect(sessA.headers.get('cache-control')).toBe('no-store')
    const sessABody = await sessA.json() as { session: Record<string, unknown>; user: Record<string, unknown> }
    expect(sessABody.session).not.toHaveProperty('token')
    expect(sessABody.session).not.toHaveProperty('ipAddress')
    expect(sessABody.session).not.toHaveProperty('userAgent')
    expect(sessABody.user.role).toBe('admin')
    const sessionAId = sessABody.session.id as string

    // 5. Sliding renewal: backdate updated_at & expires_at by 2 days, then read session
    fixture.psql([
      '-c', `
        UPDATE business.auth_session
        SET updated_at = now() - interval '2 days',
            expires_at = now() + interval '5 days'
        WHERE id = '${sessionAId}';
      `,
    ])
    const beforeRenew = new Date(fixture.psql(['-At', '-c', `SELECT expires_at FROM business.auth_session WHERE id = '${sessionAId}'`]).trim()).getTime()
    const renewedRes = await fetch(`${origin}/api/auth/get-session`, {
      headers: { cookie: cookieA },
    })
    expect(renewedRes.status).toBe(200)
    const afterRenew = new Date(fixture.psql(['-At', '-c', `SELECT expires_at FROM business.auth_session WHERE id = '${sessionAId}'`]).trim()).getTime()
    expect(afterRenew).toBeGreaterThan(beforeRenew + 60_000)

    // 5b. Sliding renewal via protected business/settings route forwards full Set-Cookie onto HTTP response
    fixture.psql([
      '-c', `
        UPDATE business.auth_session
        SET updated_at = now() - interval '2 days',
            expires_at = now() + interval '5 days'
        WHERE id = '${sessionAId}';
      `,
    ])
    const beforeProtectedRenew = new Date(fixture.psql(['-At', '-c', `SELECT expires_at FROM business.auth_session WHERE id = '${sessionAId}'`]).trim()).getTime()
    const protectedRenewRes = await fetch(`${origin}/api/settings/api-keys`, {
      headers: { cookie: cookieA },
    })
    expect(protectedRenewRes.status).toBe(200)
    const protectedRenewCookies = protectedRenewRes.headers.getSetCookie()
    expect(protectedRenewCookies.length).toBeGreaterThanOrEqual(1)
    expect(protectedRenewCookies[0]!.toLowerCase()).toContain('httponly')
    expect(protectedRenewCookies[0]!.toLowerCase()).toContain('secure')
    expect(protectedRenewCookies[0]!.toLowerCase()).toContain('samesite=lax')
    expect(protectedRenewCookies[0]!.toLowerCase()).toContain('path=/')
    const afterProtectedRenew = new Date(fixture.psql(['-At', '-c', `SELECT expires_at FROM business.auth_session WHERE id = '${sessionAId}'`]).trim()).getTime()
    expect(afterProtectedRenew).toBeGreaterThan(beforeProtectedRenew + 60_000)

    // 6. Password change enforces revokeOtherSessions=true even if client passes false, and projects JSON without token
    const loginA2 = await fetch(`${origin}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ email: 'alice@example.com', password: 'AlicePass#2026' }),
    })
    const cookieA2 = cookiePairFromSetCookies(loginA2.headers.getSetCookie())

    // Cross-origin CSRF blocked on change-password
    const csrfBlocked = await fetch(`${origin}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA, origin: 'https://evil.example' },
      body: JSON.stringify({ currentPassword: 'AlicePass#2026', newPassword: 'AliceNewPass#2026' }),
    })
    expect(csrfBlocked.status).toBe(403)

    const changePw = await fetch(`${origin}/api/auth/change-password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieA, origin, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ currentPassword: 'AlicePass#2026', newPassword: 'AliceNewPass#2026', revokeOtherSessions: false }),
    })
    expect(changePw.status).toBe(200)
    expect(changePw.headers.get('cache-control')).toBe('no-store')
    const changePwBody = await changePw.json() as Record<string, unknown>
    expect(changePwBody).not.toHaveProperty('token')
    expect((changePwBody.user as Record<string, unknown>).email).toBe('alice@example.com')
    const newCookiesAfterPw = changePw.headers.getSetCookie()
    expect(newCookiesAfterPw.length).toBeGreaterThanOrEqual(1)
    const cookieANew = cookiePairFromSetCookies(newCookiesAfterPw)

    // Old sessions A and A2 must be revoked; new session cookie works
    expect(await (await fetch(`${origin}/api/auth/get-session`, { headers: { cookie: cookieA } })).json()).toBeNull()
    expect(await (await fetch(`${origin}/api/auth/get-session`, { headers: { cookie: cookieA2 } })).json()).toBeNull()
    const validAfterPw = await (await fetch(`${origin}/api/auth/get-session`, { headers: { cookie: cookieANew } })).json() as { user: { email: string } }
    expect(validAfterPw?.user?.email).toBe('alice@example.com')

    // 7. Controlled /api/settings/api-keys: session-only, CSRF, preset-only, owner isolation
    expect((await fetch(`${origin}/api/settings/api-keys`)).status).toBe(401)

    // Reject arbitrary permissions JSON
    const badCreate = await fetch(`${origin}/api/settings/api-keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieANew, origin, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ name: 'bad', preset: 'mcp_readonly', permissions: { logs: ['write'] } }),
    })
    expect(badCreate.status).toBe(400)

    // Create valid preset key as Alice
    const createKeyRes = await fetch(`${origin}/api/settings/api-keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieANew, origin, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ name: 'alice-mcp', preset: 'mcp_readonly', expiresInDays: 7 }),
    })
    expect(createKeyRes.status).toBe(201)
    expect(createKeyRes.headers.get('cache-control')).toBe('no-store')
    const aliceKey = await createKeyRes.json() as { id: string; key: string; preset: string }
    expect(aliceKey.key.startsWith('nbmcp_')).toBe(true)
    expect(aliceKey.preset).toBe('mcp_readonly')

    // API key CANNOT access /api/settings/api-keys (403, not 401)
    const keyDenied = await fetch(`${origin}/api/settings/api-keys`, {
      headers: { 'x-api-key': aliceKey.key },
    })
    expect(keyDenied.status).toBe(403)

    // List keys as Alice returns metadata only (no plaintext or hash)
    const listAlice = await fetch(`${origin}/api/settings/api-keys`, { headers: { cookie: cookieANew } })
    expect(listAlice.status).toBe(200)
    const listAliceText = await listAlice.text()
    expect(listAliceText).not.toContain(aliceKey.key)
    expect(JSON.parse(listAliceText).items).toHaveLength(1)

    // Login as Bob -> cannot see or delete Alice's API key
    const loginBob = await fetch(`${origin}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ email: 'bob@example.com', password: 'BobPass#2026' }),
    })
    const cookieBob = cookiePairFromSetCookies(loginBob.headers.getSetCookie())

    // 7b. Targeted own-session revocation by public session.id (keeps token private, enforces ownership)
    const loginAliceSecond = await fetch(`${origin}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin },
      body: JSON.stringify({ email: 'alice@example.com', password: 'AliceNewPass#2026' }),
    })
    expect(loginAliceSecond.status).toBe(200)
    const cookieASecond = cookiePairFromSetCookies(loginAliceSecond.headers.getSetCookie())
    const aliceSess1 = await (await fetch(`${origin}/api/auth/get-session`, { headers: { cookie: cookieANew } })).json() as { session: { id: string } }
    const aliceSess2 = await (await fetch(`${origin}/api/auth/get-session`, { headers: { cookie: cookieASecond } })).json() as { session: { id: string } }
    expect(aliceSess1.session.id).not.toBe(aliceSess2.session.id)

    // Passing token instead of public id is rejected (400)
    const badRevokeToken = await fetch(`${origin}/api/auth/revoke-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieANew, origin, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ token: 'should-not-be-accepted' }),
    })
    expect(badRevokeToken.status).toBe(400)

    // Bob cannot revoke Alice's session by id (404) and Alice's second session stays active
    const crossRevoke = await fetch(`${origin}/api/auth/revoke-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieBob, origin, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ id: aliceSess2.session.id }),
    })
    expect(crossRevoke.status).toBe(404)
    expect(await (await fetch(`${origin}/api/auth/get-session`, { headers: { cookie: cookieASecond } })).json()).not.toBeNull()

    // Alice revokes her second session using her first session -> second is revoked, first remains valid
    const revokeOther = await fetch(`${origin}/api/auth/revoke-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieANew, origin, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ id: aliceSess2.session.id }),
    })
    expect(revokeOther.status).toBe(200)
    expect(revokeOther.headers.get('cache-control')).toBe('no-store')
    expect(await revokeOther.json()).toEqual({ status: true })
    expect(await (await fetch(`${origin}/api/auth/get-session`, { headers: { cookie: cookieASecond } })).json()).toBeNull()
    expect(await (await fetch(`${origin}/api/auth/get-session`, { headers: { cookie: cookieANew } })).json()).not.toBeNull()

    const listBob = await (await fetch(`${origin}/api/settings/api-keys`, { headers: { cookie: cookieBob } })).json() as { items: unknown[] }
    expect(listBob.items).toHaveLength(0)

    const crossDelete = await fetch(`${origin}/api/settings/api-keys/${aliceKey.id}`, {
      method: 'DELETE',
      headers: { cookie: cookieBob, origin, 'sec-fetch-site': 'same-origin' },
    })
    expect(crossDelete.status).toBe(404)

    // Alice deletes own key
    const ownDelete = await fetch(`${origin}/api/settings/api-keys/${aliceKey.id}`, {
      method: 'DELETE',
      headers: { cookie: cookieANew, origin, 'sec-fetch-site': 'same-origin' },
    })
    expect(ownDelete.status).toBe(200)

    // Revoke Alice's own current session by public id -> clears cookie and revokes session
    const revokeSelf = await fetch(`${origin}/api/auth/revoke-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookieANew, origin, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ id: aliceSess1.session.id }),
    })
    expect(revokeSelf.status).toBe(200)
    expect(revokeSelf.headers.getSetCookie().some(c => /max-age=0/i.test(c))).toBe(true)
    expect(await (await fetch(`${origin}/api/auth/get-session`, { headers: { cookie: cookieANew } })).json()).toBeNull()

    await server.stop()
    server = undefined

    // 8. Independent auth write connection + business read-only deployment (NUXT_DB_READONLY=1 + separate PG roles)
    fixture.psql([
      '-c', `
        CREATE ROLE ro_business_role LOGIN;
        GRANT USAGE ON SCHEMA business, runtime_logs TO ro_business_role;
        GRANT SELECT ON ALL TABLES IN SCHEMA business, runtime_logs TO ro_business_role;

        CREATE ROLE rw_auth_role LOGIN;
        GRANT USAGE ON SCHEMA business TO rw_auth_role;
        GRANT SELECT, INSERT, UPDATE, DELETE ON
          business.auth_user,
          business.auth_session,
          business.auth_account,
          business.auth_verification,
          business.auth_api_key
        TO rw_auth_role;
      `,
    ])
    const roUrl = new URL(fixture.url)
    roUrl.username = 'ro_business_role'
    const authRoleUrl = new URL(fixture.url)
    authRoleUrl.username = 'rw_auth_role'

    roServer = await startBuiltServer({
      dir,
      directoryUrl: roUrl.href,
      authUrl: authRoleUrl.href,
      readOnly: true,
    })
    const roOrigin = roServer.baseUrl

    // Login, get-session, create/delete API key, and sign-out all succeed on read-only deployment!
    const roLogin = await fetch(`${roOrigin}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: roOrigin },
      body: JSON.stringify({ email: 'bob@example.com', password: 'BobPass#2026' }),
    })
    expect(roLogin.status).toBe(200)
    const roCookie = cookiePairFromSetCookies(roLogin.headers.getSetCookie())

    const roSession = await (await fetch(`${roOrigin}/api/auth/get-session`, { headers: { cookie: roCookie } })).json() as { user: { email: string } }
    expect(roSession?.user?.email).toBe('bob@example.com')

    const roCreateKey = await fetch(`${roOrigin}/api/settings/api-keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: roCookie, origin: roOrigin, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ name: 'ro-key', preset: 'rest_readonly' }),
    })
    expect(roCreateKey.status).toBe(201)
    const roKey = await roCreateKey.json() as { id: string }

    const roDeleteKey = await fetch(`${roOrigin}/api/settings/api-keys/${roKey.id}`, {
      method: 'DELETE',
      headers: { cookie: roCookie, origin: roOrigin, 'sec-fetch-site': 'same-origin' },
    })
    expect(roDeleteKey.status).toBe(200)

    // Business read works (health 200), business write is rejected
    expect((await fetch(`${roOrigin}/api/health`)).status).toBe(200)
    const roWrite = await fetch(`${roOrigin}/api/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'roster-export' }),
    })
    expect(roWrite.status).toBeGreaterThanOrEqual(400)

    const roSignOut = await fetch(`${roOrigin}/api/auth/sign-out`, {
      method: 'POST',
      headers: { cookie: roCookie, origin: roOrigin, 'sec-fetch-site': 'same-origin' },
    })
    expect(roSignOut.status).toBe(200)
  } finally {
    await server?.stop()
    await roServer?.stop()
    fixture.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 120_000)

it('refuses to start the compiled production server when no Better Auth signing secret is configured', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'admin-auth-missing-secret-'))
  const fixture = await postgresRuntimeFixture({ dir })
  const port = await reserveLoopbackPort()
  let output = ''
  const child = spawnCompiledApp(port, {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      NUXT_BETTER_AUTH_SECRET: undefined,
      BETTER_AUTH_SECRET: undefined,
      BETTER_AUTH_SECRETS: undefined,
      NUXT_APP_SECRET: undefined,
      NUXT_POSTGRES_DIRECTORY_URL: fixture.url,
      NUXT_POSTGRES_AUTH_URL: fixture.url,
      NUXT_POSTGRES_LOG_URL: fixture.url,
      NUXT_POSTGRES_LOG_SCHEMA: 'runtime_logs',
      NUXT_FILES_DIR: join(dir, 'files'),
      NUXT_INCOMING_DIR: join(dir, 'incoming'),
      NUXT_ROSTER_EXPORT_DIR: join(dir, 'exports'),
    },
  })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => { output = (output + chunk.toString('utf8')).slice(-12000) })
  }
  try {
    const [code] = await Promise.race([
      once(child, 'exit') as Promise<[number | null, NodeJS.Signals | null]>,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`Server stayed running without auth secret:\n${output}`)), 15_000)),
    ])
    expect(code).not.toBe(0)
    expect(output.toLowerCase()).toMatch(/secret|better_auth/)
  } finally {
    await stopOwnedChild(child)
    fixture.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 30_000)
