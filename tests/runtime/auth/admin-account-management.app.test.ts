import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { cookieHeader, runAdminCli, startAuthServer, TEST_AUTH_SECRET } from './fixtures'

it('protects account management, revokes old access, and serializes concurrent disable requests', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'admin-account-management-'))
  const fixture = await postgresRuntimeFixture({ dir })
  const env = { ...fixture.env, NUXT_POSTGRES_AUTH_URL: fixture.url, NUXT_BETTER_AUTH_SECRET: TEST_AUTH_SECRET }
  const pool = new pg.Pool({ connectionString: fixture.url })
  let server: Awaited<ReturnType<typeof startAuthServer>> | undefined
  const alice = { name: '陈雪莉', email: 'alice.chen@example.com', password: 'AliceSynthetic#2026' }
  const bob = { name: '何明远', email: 'bob.he@example.com', password: 'BobSynthetic#2026' }
  const accounts = '/api/settings/admin-accounts'

  async function cli(command: string, email: string) {
    const result = await runAdminCli([command, '--email', email], env)
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  }

  try {
    const bootstrap = await runAdminCli(['bootstrap', '--email', alice.email, '--name', alice.name], env, alice.password)
    expect(bootstrap.status).toBe(0)
    const { userId: aliceId } = JSON.parse(bootstrap.stdout) as { userId: string }
    expect((await runAdminCli(['bootstrap', '--email', bob.email, '--name', bob.name], env, bob.password)).status).toBe(1)

    server = await startAuthServer({ dir, directoryUrl: fixture.url, authUrl: fixture.url })
    const base = server.baseUrl
    const request = (path: string, options?: RequestInit) => fetch(base + path, options)
    const submit = (path: string, body: object, headers: Record<string, string>) => request(path, {
      method: 'POST', headers, body: JSON.stringify(body),
    })
    const browser = { origin: base, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }

    async function signIn(person: typeof alice, status = 200) {
      const login = await submit('/api/auth/sign-in/email', { email: person.email, password: person.password }, browser)
      expect(login.status).toBe(status)
      return { ...browser, cookie: cookieHeader(login.headers.getSetCookie()) }
    }

    async function key(headers: Record<string, string>, preset: string) {
      const response = await submit('/api/settings/api-keys', { name: 'Synthetic '+ preset, preset }, headers)
      expect(response.status).toBe(201)
      return { ...browser, authorization: 'Bearer ' + (await response.json()).key }
    }

    const a = await signIn(alice)
    const create = { action: 'create', ...bob }
    expect((await request(accounts)).status).toBe(401)
    expect((await submit(accounts, create, browser)).status).toBe(401)
    expect((await request(accounts, { headers: a })).status).toBe(403)
    expect((await submit(accounts, create, a)).status).toBe(403)
    await cli('grant-account-management', alice.email)
    const adminList = await request(accounts, { headers: a })
    expect(adminList.headers.get('cache-control')).toBe('no-store')
    expect(await adminList.json()).toEqual({
      items: [{ id: aliceId, name: alice.name, email: alice.email, accountManager: true, banned: false }],
    })
    for (const preset of ['rest_automation', 'mcp_ingestion']) {
      const authKey = await key(a, preset)
      expect((await request(accounts, { headers: authKey })).status).toBe(403)
      expect((await submit(accounts, create, { ...a, ...authKey })).status).toBe(403)
    }
    expect((await submit(accounts, create, { ...a, origin: 'https://external.example', 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await submit(accounts, { ...create, accountManager: true }, a)).status).toBe(400)

    const creation = await submit(accounts, create, a)
    expect(creation.status).toBe(201)
    const { id: bobId, auditId } = await creation.json() as { id: string; auditId: string }
    expect(auditId).toBeTruthy()
    expect((await submit(accounts, create, a)).status).toBe(409)
    const b = await signIn(bob)
    const bobKey = await key(b, 'rest_automation')
    const bobMcp = await key(b, 'mcp_ingestion')
    expect((await request(accounts, { headers: b })).status).toBe(403)
    expect((await submit(accounts, { action: 'disable', id: aliceId }, b)).status).toBe(403)
    expect((await submit(accounts, { action: 'disable', id: aliceId }, a)).status).toBe(409)
    expect((await request('/api/jobs/kinds', { headers: a })).status).toBe(200)

    const exportRequest = await submit('/api/roster/exports/current/little-giant', { clientRequestId: randomUUID() }, b)
    expect(exportRequest.status).toBe(202)
    const { jobId: exportId } = await exportRequest.json()
    const artifact = '/api/job-artifacts/' + exportId
    await expect.poll(async () => (await request('/api/jobs/' + exportId, { headers: a }).then(r => r.json())).state,
      { timeout: 15_000 }).toBe('done')
    const download = await request(artifact, { headers: b })
    expect(download.status).toBe(200)
    const bytes = Buffer.from(await download.arrayBuffer())
    expect(bytes.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]))

    let queuedId: string
    const scheduler = await pool.connect()
    try {
      // Hold the worker's scheduler gate so the normal HTTP submission stays queued until disable commits.
      await scheduler.query('SELECT pg_advisory_lock(144814, 1)')
      const queued = await submit('/api/jobs', {
        kind: 'roster_export_cleanup', params: { clientRequestId: randomUUID() },
      }, b)
      expect(queued.status).toBe(202)
      queuedId = (await queued.json()).jobId
      expect(await request('/api/jobs/' + queuedId, { headers: b }).then(r => r.json())).toMatchObject({ state: 'queued' })
      const disable = await submit(accounts, { action: 'disable', id: bobId }, a)
      expect(disable.status).toBe(200)
      expect(await disable.json()).toMatchObject({ id: bobId, auditRecorded: true })
      expect((await request(artifact, { headers: b })).status).toBe(401)
      expect((await request(artifact, { headers: bobKey })).status).toBe(401)
      expect((await submit('/mcp', { jsonrpc: '2.0', method: 'tools/list', id: 1 }, bobMcp)).status).toBe(401)
      await signIn(bob, 401)
    } finally {
      await scheduler.query('SELECT pg_advisory_unlock(144814, 1)')
      scheduler.release()
    }
    await expect.poll(async () => request('/api/jobs/' + queuedId, { headers: a }).then(r => r.json()),
      { timeout: 10_000 }).toMatchObject({ state: 'failed' })
    await expect.poll(async () => {
      const query = new URLSearchParams({ taskId: queuedId, operation: 'task.authorization.denied' })
      return (await request('/api/logs?' + query, { headers: a }).then(r => r.json())).rows
    }, { timeout: 10_000 }).toMatchObject([{ errorCode: 'initiator_revoked' }])

    expect((await submit(accounts, { action: 'restore', id: bobId }, a)).status).toBe(200)
    expect((await request(artifact, { headers: b })).status).toBe(401)
    expect((await request(artifact, { headers: bobKey })).status).toBe(401)
    const bRestored = await signIn(bob)
    const restoredDownload = await request(artifact, { headers: bRestored })
    expect(restoredDownload.status).toBe(200)
    expect(Buffer.from(await restoredDownload.arrayBuffer())).toEqual(bytes)
    expect((await request(accounts, { headers: bRestored })).status).toBe(403)

    const expectedAudit = { operation: 'auth.account.create', outcome: 'success', resourceId: bobId,
      actor: { type: 'admin', id: aliceId, via: 'session' } }
    let duplicateAuditId: string | undefined
    for (const [field, id] of [['actorId', aliceId], ['resourceId', bobId]] as const) {
      const query = new URLSearchParams({ [field]: id, source: 'auth', operation: 'auth.account.create', outcome: 'success' })
      const result = (await request('/api/logs?' + query, { headers: a }).then(r => r.json())).rows
      expect(result).toMatchObject([expectedAudit])
      expect(JSON.stringify(result)).not.toContain(bob.email)
      query.set('outcome', 'denied')
      const denied = (await request('/api/logs?' + query, { headers: a }).then(r => r.json())).rows
      const duplicate = denied.filter((row: { errorCode?: string }) => row.errorCode === 'admin_email_exists')
      expect(duplicate).toMatchObject([{ ...expectedAudit, outcome: 'denied', id: expect.any(String) }])
      expect(JSON.stringify(duplicate)).not.toContain(bob.email)
      duplicateAuditId ??= duplicate[0].id
      expect(duplicate[0].id).toBe(duplicateAuditId)
    }
    expect(await request('/api/logs/' + auditId, { headers: a }).then(r => r.json())).toMatchObject(expectedAudit)

    await cli('grant-account-management', bob.email)
    expect((await request(accounts, { headers: bRestored })).status).toBe(200)
    expect((await submit(accounts, { action: 'disable', id: bobId }, a)).status).toBe(200)
    expect((await submit(accounts, { action: 'restore', id: bobId }, a)).status).toBe(200)
    const bManager = await signIn(bob)
    expect((await request(accounts, { headers: bManager })).status).toBe(200)

    // An existing session can outlive a missing login credential. It cannot
    // remove the only other designated administrator who can still sign in.
    await pool.query("DELETE FROM business.auth_account WHERE user_id = $1 AND provider_id = 'credential'", [aliceId])
    const last = await submit(accounts, { action: 'disable', id: bobId }, a)
    expect(last.status).toBe(409)
    expect(await last.json()).toMatchObject({ error: { code: 'last_login_capable_manager' } })
    expect((await request(accounts, { headers: bManager })).status).toBe(200)
    expect((await runAdminCli(['reset-password', '--email', alice.email], env, alice.password)).status).toBe(0)
    const aManager = await signIn(alice)

    const outcomes = await Promise.all([
      submit(accounts, { action: 'disable', id: bobId }, aManager),
      submit(accounts, { action: 'disable', id: aliceId }, bManager),
    ])
    expect(outcomes.map(r => r.status).sort()).toEqual([200, 401])
    const winner = outcomes[0]!.ok ? aManager : bManager
    const loserId = outcomes[0]!.ok ? bobId : aliceId
    const loser = outcomes[0]!.ok ? bob : alice
    expect((await submit(accounts, { action: 'restore', id: loserId }, winner)).status).toBe(200)
    expect((await request(accounts, { headers: await signIn(loser) })).status).toBe(200)
    expect((await submit(accounts, { action: 'disable', id: loserId }, winner)).status).toBe(200)
    await cli('revoke-account-management', loser.email)
    expect((await submit(accounts, { action: 'restore', id: loserId }, winner)).status).toBe(200)
    expect((await request(accounts, { headers: await signIn(loser) })).status).toBe(403)
  } finally {
    await server?.stop()
    await pool.end()
    fixture.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 90_000)
