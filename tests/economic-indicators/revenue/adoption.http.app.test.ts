import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { enterprise } from '../../../db/postgresql/enterprise-tables'
import { nativeAppAdapter } from '../../support/native-app'

const dir = mkdtempSync(join(tmpdir(), 'indicator-http-'))
const app = nativeAppAdapter({ dir, token: 'indicator-fixture' })
const base = '/api/economic-indicators/'
let enterpriseId: number

beforeAll(async () => {
  await app.prepare()
  const [row] = await app.db.insert(enterprise).values({ name: '营收核对企业', nameNorm: '营收核对企业' }).returning()
  enterpriseId = row!.id
  await app.start()
}, 60000)

afterAll(async () => {
  await app.close()
  rmSync(dir, { recursive: true, force: true })
})

async function post(path: string, body: object) {
  const response = await app.request(base + path, { method: 'POST', body: JSON.stringify(body) })
  expect(response.status, await response.clone().text()).toBe(201)
  return response.json()
}

it('keeps a reported zero and its source available before any adoption', async () => {
  const scope = { enterpriseId, metric: 'revenue', year: 2025, basis: '年度实绩' }
  const source = { ...scope, originalValue: '0.00', unit: '万元', amount: '0.00', material: '年度审计报告', locator: '第8页' }
  const saved = await post('values', source)
  const query = new URLSearchParams({ ...scope, year: String(scope.year), enterpriseId: String(enterpriseId) })
  const provenance = await (await app.request(base + 'provenance?' + query)).json()
  expect(provenance.values).toContainEqual(expect.objectContaining({ ...source, id: saved.id }))
  expect(await (await app.request(base + 'values')).json()).toMatchObject({ rows: [] })
})

it('serializes competing replacements and traces the chosen material even at the same amount', async () => {
  const scope = { enterpriseId, metric: 'revenue', year: 2024, basis: '审计口径' }
  const exact = { ...scope, amount: '120', originalValue: '120', unit: '万元' }
  const first = await post('values', { ...exact, material: '初稿', locator: '表1!C2' })
  const second = await post('values', { ...exact, material: '复核稿', locator: '表2!A9' })
  const interval = await post('values', { ...scope, originalValue: '100至150', unit: '万元', lower: '100', upper: '150', material: '区间材料', locator: '页7' })
  const blank = await post('values', { ...scope, originalValue: null, unit: '万元', material: '空白申报表', locator: '页4' })
  const initial = await post('adoptions', { valueId: first.id, predecessorId: null, actor: '甲', reason: '初次核实' })
  const replacement = { valueId: second.id, predecessorId: initial.id, actor: '乙', reason: '签章版确认' }
  const switched = await post('adoptions', replacement)
  const query = new URLSearchParams({ ...scope, year: String(scope.year), enterpriseId: String(enterpriseId) })
  const read = async () => (await app.request(base + 'provenance?' + query)).json()
  const provenance = await read()
  expect(provenance.values).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: blank.id, amount: null, lower: null, upper: null }),
    expect.objectContaining({ id: interval.id, amount: null, lower: '100', upper: '150' }),
  ]))
  expect(provenance.history).toEqual([
    expect.objectContaining({ valueId: second.id, actor: replacement.actor, reason: replacement.reason, isCurrent: true, id: switched.id, adoptedAt: expect.any(String) }),
    expect.objectContaining({ id: initial.id, valueId: first.id, actor: '甲', reason: '初次核实' }),
  ])
  const results = await Promise.all([interval.id, first.id].map(valueId => app.request(base + 'adoptions', {
    method: 'POST', body: JSON.stringify({ valueId, predecessorId: switched.id, actor: '核算人', reason: '复议' }),
  })))
  expect(results.map(r => r.status).sort()).toEqual([201, 409])
  const after = await read()
  expect(after.history).toHaveLength(3)
  const list = await (await app.request(base + 'values')).json()
  expect(list.rows).toEqual([expect.objectContaining({ ...scope, valueId: after.history[0].valueId })])
})

it('keeps current decisions independent across enterprise, year and reporting basis and pages the filtered list', async () => {
  const [other] = await app.db.insert(enterprise).values({ name: '独立核算企业', nameNorm: '独立核算企业' }).returning()
  for (const [id, year, basis] of [[enterpriseId, 2022, '决算'], [other!.id, 2022, '决算'], [enterpriseId, 2023, '决算'], [enterpriseId, 2022, '快报']] as const) {
    const source = await post('values', { enterpriseId: id, metric: 'revenue', year, basis, originalValue: '5', unit: '万元', amount: '5', material: '报告第一版', locator: '页1' })
    await post('adoptions', { valueId: source.id, predecessorId: null, actor: '甲', reason: '独立核对' })
  }
  const filtered = async (query: string) => (await app.request(base + 'values?' + query)).json()
  const prefix = 'basis=决算&year=2022&limit=1&page='
  expect(await filtered(prefix + '1')).toMatchObject({ total: 2, rows: [{ enterpriseId, year: 2022, basis: '决算' }] })
  expect(await filtered(prefix + '2')).toMatchObject({ total: 2, rows: [{ enterpriseId: other!.id }] })
  expect(await filtered('enterpriseId=' + enterpriseId + '&year=2022&basis=快报')).toMatchObject({ total: 1, rows: [{ enterpriseId, basis: '快报' }] })
})

it('rejects unauthorized input and reversed high-precision intervals without recording any source', async () => {
  const body = JSON.stringify({ enterpriseId, metric: 'revenue', year: 2018, basis: '送审', originalValue: null, unit: '元',
    lower: '9007199254740992.01', upper: '9007199254740992.00', material: '送审稿', locator: '页1' })
  expect((await app.request(base + 'values', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status).toBe(401)
  expect((await app.request(base + 'values', { method: 'POST', body })).status).toBe(400)
  expect((await app.request(base + 'values', { method: 'POST', body: JSON.stringify({ ...JSON.parse(body), lower: '待核对' }) })).status).toBe(400)
  expect(await (await app.request(base + 'provenance?enterpriseId=' + enterpriseId + '&metric=revenue&year=2018&basis=送审')).json())
    .toEqual({ history: [], values: [] })
})
