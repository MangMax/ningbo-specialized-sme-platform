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
    expect.objectContaining({ ...replacement, id: switched.id, adoptedAt: expect.any(String) }),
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
