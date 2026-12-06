import { closePostgresAuthDb } from '../../../db/postgresql/auth-client'
import { closePostgresDirectoryDb, usePostgresDirectoryDb } from '../../../db/postgresql/client'
import { enterprise } from '../../../db/postgresql/enterprise-tables'
import { fixtureSessionActor } from '../../support/admin-auth'
import { fixtureRestSession } from '../../support/fixture-rest-auth'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp, createRouter, defineEventHandler, toNodeListener } from 'h3'
const dir = mkdtempSync(join(tmpdir(), 'facts-browser-307-'))
let postgres: Awaited<ReturnType<typeof postgresRuntimeFixture>> | undefined
let server: Server, base: string, sessionCookie: string
beforeAll(async () => {
  postgres = await postgresRuntimeFixture({ dir })
  vi.stubEnv('NUXT_POSTGRES_DIRECTORY_URL', postgres.url)
  vi.stubEnv('NUXT_DB_READONLY', '0')
  vi.stubGlobal('defineEventHandler', defineEventHandler)
  vi.stubGlobal('useRuntimeConfig', () => ({ apiToken: 'synthetic', }))
  const { middleware, cookie } = await fixtureRestSession('synthetic')
  sessionCookie = cookie
  const { browserEnterpriseFactsRoute } = await import('../../../layers/sme-roster/server/utils/browser-enterprise-facts')
  const get = (await import('../../../layers/sme-roster/server/api/roster/enterprises/[id]/facts.get')).default
  const router = createRouter()
    .get('/api/roster/enterprises/:id/facts', get)
    .post('/api/roster/enterprises/:id/facts/browser-preflight', browserEnterpriseFactsRoute('preflight'))
    .post('/api/roster/enterprises/:id/facts/browser-commit', browserEnterpriseFactsRoute('commit'))
  server = createServer(toNodeListener(createApp().use(middleware).use(router)))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
}, 30_000)
afterAll(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()))
  await closePostgresAuthDb()
  await closePostgresDirectoryDb()
  postgres?.close()
  rmSync(dir, { recursive: true, force: true })
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})
async function http(id: number, action = '', body?: unknown, origin?: string, auth = true) {
  const response = await fetch(`${base}/api/roster/enterprises/${id}/facts${action}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(auth ? { cookie: sessionCookie } : {}), ...(body ? { origin: origin ?? base } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  return { status: response.status, body: await response.json() }
}
it('browser lifecycle records actual adapter with preflight replay and rejects cross-origin disabled and forged actor commands', async () => {
  const [saved] = await usePostgresDirectoryDb().insert(enterprise).values({ name: '合成307', nameNorm: '合成307' }).returning({ id: enterprise.id })
  const id = saved!.id
  expect((await http(id, '', undefined, undefined, false)).status).toBe(401)
  const initial = (await http(id)).body
  const fact = { kind: 'moved_in', source: { reference: '合成来源', statement: '迁入宁波，来源地未知' }, city: null, observed: { precision: 'month', value: '2026-10' }, effective: { precision: 'unknown', value: null } }
  let sequence = 0
  async function commit(action: string, extra: object) {
    const request = { action, ...extra, basis: '核对原文', expectedVersion: (await http(id)).body.version, idempotencyKey: `browser-${++sequence}` }
    const plan = await http(id, '/browser-preflight', request)
    expect(plan.status).toBe(200)
    const body = { request, planHash: plan.body.planHash }
    const result = await http(id, '/browser-commit', body)
    expect(result.status).toBe(200)
    expect(await http(id, '/browser-commit', body)).toEqual(result)
    return result.body
  }
  const input = { action: 'assert', fact, basis: '依据', expectedVersion: initial.version, idempotencyKey: 'gate' }
  expect((await http(id, '/browser-preflight', input, base, false)).status).toBe(401)
  expect((await http(id, '/browser-preflight', input, 'https://other.example')).status).toBe(403)
  expect((await http(id, '/browser-preflight', { ...input, actor: { type: 'user', id: 'forged' } })).status).toBe(400)
  expect((await http(id)).body).toEqual(initial)
  const first = await commit('assert', { fact })
  await commit('confirm', { factId: first.factId })
  const corrected = await commit('replace', { factId: first.factId, fact: { ...fact, kind: 'moved_out' } })
  await commit('withdraw', { factId: corrected.factId })
  const read = (await http(id)).body
  expect(read.facts.map((r: any) => r.status)).toEqual(['replaced', 'withdrawn'])
  expect(read.history.map((r: any) => r.action)).toEqual(['assert', 'confirm', 'replace', 'replace', 'withdraw'])
  expect(read.history[0]).toMatchObject({ fact, actor: fixtureSessionActor, basis: '核对原文' })
})
