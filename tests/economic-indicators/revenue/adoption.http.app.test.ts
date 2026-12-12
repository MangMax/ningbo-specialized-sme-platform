import ExcelJS from 'exceljs'
import { planLegacyEnterpriseDirectory } from '../../../layers/core/server/public'
import { eq } from 'drizzle-orm'
import { LEGACY_147_FIELD_CATALOG } from '../../../tools/legacy-baseline/field-catalog'
import { appendObservations, indicatorSourceColumns } from '../../../layers/economic-indicators/server/utils/source-observations'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { indicatorValue } from '../../../db/postgresql/indicator-tables'
import { enterprise, enterpriseMerge } from '../../../db/postgresql/enterprise-tables'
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
  const trustedActor = 'admin:fixture-admin-u1:key:fixture-admin-k1'
  expect(provenance.history).toEqual([
    expect.objectContaining({ valueId: second.id, actor: trustedActor, reason: replacement.reason, isCurrent: true, id: switched.id, adoptedAt: expect.any(String) }),
    expect.objectContaining({ id: initial.id, valueId: first.id, actor: trustedActor, reason: '初次核实' }),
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

it('registers selected indicators together and preserves source cells and previous candidates on partial input', async () => {
  const scope = { enterpriseId, year: 2020, basis: '年度实绩', material: '审计表 V1' }
  const row = { metric: 'rdStaff', unit: '人', originalValue: '12人', amount: '12', locator: '人员!A8' }
  const saved = await post('materials', { ...scope, values: [row,
    { metric: 'mainRevenue', unit: '万元', originalValue: '85', amount: '85', locator: '损益!C4' },
    { metric: 'assets', unit: '亿元', amount: '1.5', locator: '资产!B3' },
    { metric: 'rdRatio', unit: '%', originalValue: '约3%', amount: '3', locator: '摘要!B5' }] })
  expect(saved.values).toHaveLength(4)
  await post('materials', { ...scope, material: '补充', values: [{ metric: 'assets', unit: '元', amount: '0', locator: '资产!D4' }] })
  const read = async (metric: string) => (await app.request(base + 'provenance?' + new URLSearchParams({
    enterpriseId: String(enterpriseId), year: '2020', basis: scope.basis, metric }))).json()
  expect(await read('rdStaff')).toMatchObject({ values: [{ ...row, ...scope }], history: [] })
  expect(await read('rdRatio')).toMatchObject({ values: [{ formula: null, originalValue: '约3%', locator: '摘要!B5' }] })
  for (const invalid of [{ ...row, amount: '2.5' }, { ...row, unit: '万元' }]) {
    expect((await app.request(base + 'materials', { method: 'POST', body: JSON.stringify({ ...scope, values: [
      { metric: 'assets', unit: '元', amount: '99', locator: 'D1' }, invalid] }) })).status).toBe(400)
  }
  expect((await read('assets')).values.map((v: {amount:string}) => v.amount)).toEqual(['0', '1.5'])
})

it('freezes the adopted operands, mixed-unit percentage and unavailable reasons when sources change', async () => {
  const scope = { enterpriseId, year: 2021, basis: '合并报表' }
  const record = async (material: string, values: object[]) => (await post('materials', { ...scope, material, values })).values
  const calculate = async () => (await record('复核计算', [{ metric: 'rdRatio', calculate: true }]))[0]
  const adopt = (valueId: number, predecessorId = null as number | null) =>
    post('adoptions', { valueId, predecessorId, actor: '甲', reason: '复核' })
  const [n, zero, other] = await record('决算书', [
    { metric: 'rdExpense', locator: 'B5', amount: '25000', unit: '元' },
    { metric: 'revenue', locator: 'C5', amount: '0', unit: '万元' },
    { metric: 'mainRevenue', locator: 'D5', amount: '1', unit: '亿元' },
  ])
  await adopt(n.id)
  await adopt(other.id)
  expect(await calculate()).toMatchObject({ numeratorId: n.id, denominatorId: null, amount: null, unavailableReason: '缺少已采用营业收入' })
  const first = await adopt(zero.id)
  expect(await calculate()).toMatchObject({ denominatorId: zero.id, amount: null, unavailableReason: '营业收入为零' })
  const [d] = await record('复核稿', [{ metric: 'revenue', amount: '80', unit: '万元', locator: 'C6' }])
  const second = await adopt(d.id, first.id)
  const ratio = await calculate()
  expect(ratio).toMatchObject({ numeratorId: n.id, denominatorId: d.id, formula: '研发费用 ÷ 营业收入 × 100%', amount: '3.125', unit: '%', unavailableReason: null })
  await adopt(zero.id, second.id)
  const trace = await (await app.request(base + 'provenance?' + new URLSearchParams({
    enterpriseId: String(enterpriseId), metric: 'rdRatio', year: '2021', basis: scope.basis }))).json()
  expect(trace.values[0]).toMatchObject({ id: ratio.id, denominatorId: d.id, amount: '3.125' })
  expect(trace.operands).toEqual(expect.arrayContaining([expect.objectContaining({ id: d.id, locator: 'C6', amount: '80' }),
    expect.objectContaining({ id: n.id, locator: 'B5', unit: '元' })]))
})

it('filters only adopted values in comparable units and orders the entire result before paging', async () => {
  const basis = '跨页排序'
  const material = async (year: number, value: object, adopt = true) => {
    const saved = await post('values', { enterpriseId, metric: 'revenue', year, basis, unit: '万元', material: '年报', locator: 'C4', ...value })
    if (adopt) await post('adoptions', { valueId: saved.id, predecessorId: null, actor: '审核', reason: '已核对' })
  }
  await material(2010, { unit: '元', amount: '10000' })
  await material(2011, { amount: '1' })
  await material(2012, { amount: '8' })
  await material(2013, { lower: '3', upper: '6' })
  await material(2014, {})
  await material(2015, { amount: '9' }, false)
  const list = async (query: string) => (await app.request(base + 'values?metric=revenue&basis=' + encodeURIComponent(basis) + '&' + query)).json()
  const sorted = 'name=' + encodeURIComponent('营收核对') + '&sort=amount:desc,year:desc&limit=2'
  expect(await list(sorted)).toMatchObject({ total: 5, rows: [{ year: 2012 }, { year: 2013 }] })
  expect(await list(sorted + '&page=2')).toMatchObject({ rows: [{ year: 2011 }, { year: 2010 }] })
  expect(await list('sort=amount:asc&limit=1&page=5')).toMatchObject({ rows: [{ year: 2014 }] })
  expect(await list('min=1&max=1&sort=year:asc')).toMatchObject({ total: 2, rows: [{ year: 2010 }, { year: 2011 }] })
  expect(await list('kind=interval&min=2&max=6')).toMatchObject({ total: 1, rows: [{ year: 2013 }] })
  expect(await list('min=4&max=6')).toMatchObject({ total: 0 })
  expect(await list('kind=missing')).toMatchObject({ total: 1, rows: [{ year: 2014 }] })
})

it('requires a metric for value ordering at every priority and keeps incompatible legacy units out of comparisons', async () => {
  for (const sort of ['amount:asc', 'year:desc,amount:desc']) {
    expect((await app.request(base + 'values?sort=' + sort)).status).toBe(400)
  }
  const basis = '单位核对'
  for (const [year, unit, amount] of [[2000, '万元', '1'], [2001, '元', '11000']] as const) {
    const saved = await post('values', { enterpriseId, metric: 'revenue', year, basis, unit, amount, material: '原表', locator: 'B2' })
    await post('adoptions', { valueId: saved.id, predecessorId: null, actor: '复核', reason: '按原件' })
  }
  const legacy = { enterpriseId, metric: 'revenue' as const, year: 2002, basis, unit: '人', amount: '999', material: '旧表', locator: 'B2' }
  expect((await app.request(base + 'values', { method: 'POST', body: JSON.stringify(legacy) })).status).toBe(400)
  const [existing] = await app.db.insert(indicatorValue).values(legacy).returning()
  await post('adoptions', { valueId: existing!.id, predecessorId: null, actor: '复核', reason: '旧数据读回' })
  const list = async (suffix: string) => (await app.request(base + 'values?metric=revenue&basis=' + encodeURIComponent(basis) + suffix)).json()
  expect(await list('&sort=amount:desc')).toMatchObject({ rows: [{ year: 2001 }, { year: 2000 }, { year: 2002, unit: '人' }] })
  expect(await list('&min=1.01')).toMatchObject({ total: 1, rows: [{ year: 2001 }] })
})

it('reads annual source observations independently of local materials, decisions and other enterprises', async () => {
  const [owner, other] = await app.db.insert(enterprise).values([
    { name: '年度甲', nameNorm: '年度甲' }, { name: '年度乙', nameNorm: '年度乙' },
  ]).returning()
  const enterpriseId = owner!.id
  const scope = { enterpriseId, metric: 'revenue', year: 2025, basis: '年度实绩' }
  const local = await post('values', { ...scope, originalValue: '8', unit: '万元', amount: '8', material: '审计报告', locator: 'B2' })
  const chosen = await post('adoptions', { valueId: local.id, predecessorId: null, actor: '复核', reason: '按审计原件' })
  const read = async (year: number, id = enterpriseId) => (await app.request(base + 'provenance?' +
    new URLSearchParams({ ...scope, enterpriseId: String(id), year: String(year) }))).json()
  const approved = LEGACY_147_FIELD_CATALOG.filter(field =>
    field.targetModule === 'economic-indicators' && field.disposition === 'target_module')
  expect(indicatorSourceColumns.toSorted()).toEqual(approved.map(field => field.sourceColumn).sort())
  const row = {
    ...Object.fromEntries(approved.map(field => [field.sourceColumn, null])),
    id: 82, credit_code: '91330200000000000E', revenue_scale_last2year: '0.00', rd_staff_count_lastyear: 12,
    revenue_scale_thisyear: '9007199254740992.01', business_income_thisyear: '7500万-1亿',
    mainbusinessincome_thisyear: '17.00', main_income_thisyear: '18.00', 'R&D_percentage_thisyear': '3.45',
    revenue_scale_nextyear: '9.00', mainbusinessincome_next2year: '10.00',
  }
  const pull = () => app.db.transaction(tx => appendObservations(tx, [[enterpriseId, [row]]]))
  expect(await pull()).toBe(9)
  expect(await pull()).toBe(0)
  expect((await read(2023)).observations).toMatchObject([{ amount: '0.00', unit: '万元' }])
  expect((await read(2024)).observations).toMatchObject([{ amount: '12', unit: '人' }])
  // A prior pull labelled this observation as actual before the conflicting definitions were identified.
  await app.db.update(indicatorValue).set({ basis: '年度实绩' }).where(eq(indicatorValue.locator, 'revenue_scale_thisyear'))
  expect((await read(2025)).observations).toEqual(expect.arrayContaining([
    expect.objectContaining({ sourceRowId: 82, material: 'enterprise_zjtx_summary', locator: 'revenue_scale_thisyear', basis: '口径待核', amount: '9007199254740992.01' }),
    expect.objectContaining({ interval: true, amount: null, originalValue: '7500万-1亿' }),
    expect.objectContaining({ metric: 'mainRevenue', locator: 'main_income_thisyear', amount: '18.00' }),
    expect.objectContaining({ metric: 'mainRevenue', locator: 'mainbusinessincome_thisyear', amount: '17.00' }),
    expect.objectContaining({ metric: 'rdRatio', amount: '3.45', unit: '%' }),
  ]))
  expect((await read(2026)).observations).toMatchObject([{ basis: '口径待核', amount: '9.00' }])
  expect((await read(2027)).observations).toMatchObject([{ basis: '口径待核', amount: '10.00' }])
  expect(await read(2025, other!.id)).toEqual({ values: [], history: [] })
  Object.assign(row, { revenue_scale_thisyear: '7.50', rd_staff_count_lastyear: null })
  expect(await pull()).toBe(2)
  expect((await read(2024)).observations).toMatchObject([{ amount: null, originalValue: null }])
  const after = await read(2025)
  expect(after.observations).toHaveLength(5)
  expect(after.observations).toContainEqual(expect.objectContaining({ metric: 'revenue', basis: '口径待核', amount: '7.50' }))
  const [source] = await app.db.select({ id: indicatorValue.id }).from(indicatorValue)
    .where(eq(indicatorValue.locator, 'revenue_scale_thisyear'))
  expect((await app.request(base + 'adoptions', { method: 'POST', body: JSON.stringify({
    valueId: source!.id, predecessorId: chosen.id, actor: '复核', reason: '旧源仅供查阅',
  }) })).status).toBe(404)
  expect(after.values).toEqual([local])
  expect(after.history).toEqual([chosen])
})

it('keeps merged codes historical and unresolved codes pending while only the unique current code feeds daily statistics', async () => {
  const old = '91330200000000003P', current = '91330200000000000E', second = '91330200000000001H'
  const [owner] = await app.db.insert(enterprise).values({ name: '归属甲', nameNorm: '归属甲', usccNorm: old }).returning()
  const id = owner!.id
  const scope = { enterpriseId: id, metric: 'revenue', year: 2025, basis: '年度实绩' }
  const local = await post('values', { ...scope, originalValue: '8', amount: '8', unit: '万元', material: '审计报告', locator: 'B2' })
  const chosen = await post('adoptions', { valueId: local.id, predecessorId: null, actor: '复核', reason: '按审计原件' })
  const read = async (enterpriseId = id) => (await app.request(base + 'provenance?' +
    new URLSearchParams({ ...scope, enterpriseId: String(enterpriseId), year: '2025' }))).json()
  const daily = async () => {
    const response = await app.request(base + 'panorama-export?' + new URLSearchParams({
      year: '2025', basis: scope.basis, report: 'daily',
      filter: JSON.stringify({ mode: 'all', rules: [{ field: 'name', op: 'contains', value: '归属' }] }),
    }))
    expect(response.status).toBe(200)
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await response.arrayBuffer())
    const sheet = book.getWorksheet('日常统计')!
    expect(sheet.getCell('AQ1').value).toBe('旧源观察 · 2025年营业收入（万元，口径待核）')
    expect(sheet.getCell('N2').value).toBe('8 万元（年度实绩）')
    return Array.from({ length: sheet.rowCount - 1 }, (_, i) => sheet.getCell('AQ' + (i + 2)).value)
  }
  const pull = async (sourceId: number, code: string, amount: string | null) => {
    const row = { ...Object.fromEntries(indicatorSourceColumns.map(c => [c, null])),
      id: sourceId, credit_code: code, revenue_scale_thisyear: amount }
    const plan = await planLegacyEnterpriseDirectory(app.db, [row])
    expect([...plan.matches.keys()]).toEqual([id])
    await app.db.transaction(tx => appendObservations(tx, [...plan.matches]))
  }
  await pull(83, old, '888')
  expect(await daily()).toEqual([888])
  expect.soft((await read()).observations).toMatchObject([{ sourceUscc: old, attribution: 'current', amount: '888' }])
  await app.db.update(enterprise).set({ usccNorm: current }).where(eq(enterprise.id, id))
  expect.soft((await read()).observations).toMatchObject([{ sourceUscc: old, attribution: 'pending', amount: '888' }])
  expect(await daily()).toEqual([null])
  const [other, prior] = await app.db.insert(enterprise).values([
    { name: '归属乙', nameNorm: '归属乙', usccNorm: old },
    { name: '归属丙', nameNorm: '归属丙', usccNorm: second },
  ]).returning()
  expect.soft((await read()).observations).toMatchObject([{ attribution: 'pending' }])
  expect((await read(other!.id)).observations).toBeUndefined()
  expect(await daily()).toEqual([null, null, null])
  await app.db.insert(enterpriseMerge).values([
    { fromEnterpriseId: other!.id, intoEnterpriseId: prior!.id, basis: '旧档归并', recordedAt: '2026-01-01' },
    { fromEnterpriseId: prior!.id, intoEnterpriseId: id, basis: '旧档归并', recordedAt: '2026-01-02' },
  ])
  await pull(83, old, '889')
  await pull(84, second, '777')
  expect.soft((await read()).observations).toMatchObject([
    { sourceUscc: second, attribution: 'historical', amount: '777' },
    { sourceUscc: old, attribution: 'historical', amount: '889' },
  ])
  expect(await daily()).toEqual([null])
  await pull(85, current, '999')
  expect(await daily()).toEqual([999])
  const [duplicate] = await app.db.insert(enterprise).values({ name: '同码另企', nameNorm: '同码另企', usccNorm: current.toLowerCase() }).returning()
  expect.soft((await read()).observations[0]).toMatchObject({ attribution: 'pending', amount: '999' })
  expect.soft(await daily()).toEqual([null])
  await app.db.update(enterprise).set({ usccNorm: null }).where(eq(enterprise.id, duplicate!.id))
  await pull(85, current, null)
  const after = await read()
  expect.soft(after.observations[0]).toMatchObject({ attribution: 'current', sourceUscc: current, originalValue: null })
  expect(after.values).toEqual([local])
  expect(after.history).toEqual([chosen])
  expect(await daily()).toEqual([null])
})
