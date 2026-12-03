import ExcelJS from 'exceljs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { qualificationExportFixture } from '../../roster/current-export/fixtures/qualification-export'

const app = qualificationExportFixture()
const endpoint = '/api/economic-indicators/panorama'
const scope = { year: 2024, basis: '年度实绩' }
const query = (parameters = {}) => fetch(app.url(endpoint + '?' + new URLSearchParams({ year: '2024', basis: scope.basis, ...parameters })))
async function post(path: string, body: object) {
  const response = await fetch(app.url('/api/economic-indicators/' + path), { method: 'POST', headers: app.headers, body: JSON.stringify(body) })
  expect(response.status, await response.clone().text()).toBe(201)
  return response.json()
}
async function report(enterpriseId: number, metric: string, data: object, predecessorId: number | null = null) {
  const material = await post('materials', { ...scope, enterpriseId, material: '年度审计报告', values: [{ metric, locator: '报表!C4', ...data }] })
  return post('adoptions', { valueId: material.values[0].id, predecessorId, actor: '经办人', reason: '已核实' })
}
beforeAll(async () => {
  await app.start()
}, 60000)
afterAll(() => app.close())

it('filters current qualifications and annual revenue across the entire district before ranking tied and mixed-unit expenses', async () => {
  const firms = []
  for (const name of ['甲厂','乙厂','丙厂','丁厂','戊厂']) firms.push((await app.candidate(name)).enterprise.id)
  const [a,b,c,d,e] = firms as [number, number, number, number, number]
  const initial = await report(a, 'revenue', { amount: '1', unit: '亿元' })
  await report(b, 'revenue', { lower: '10000', upper: '12000', unit: '万元' })
  await report(c, 'revenue', { lower: '9999', upper: '10001', unit: '万元' })
  await report(d, 'revenue', { lower: '11000', unit: '万元' })
  await report(e, 'revenue', { amount: '0', unit: '元' })
  await report(a, 'rdExpense', { amount: '100', unit: '元' })
  await report(b, 'rdExpense', { amount: '1', unit: '万元' })
  await report(d, 'rdExpense', { amount: '10000', unit: '元' })
  const expired = await app.candidate('已到期企业', [{ eventType: 'award', year: 2010 }])
  await report(expired.enterprise.id, 'revenue', { amount: '2', unit: '亿元' })
  const filter = { district: '鄞州区', title: 'specialized_sme', revenueMin: '10000', sort: 'rdExpense:desc', limit: '1' }
  async function read(extra = {}) {
    const response = await query({ ...filter, ...extra })
    expect(response.status).toBe(200)
    return response.json()
  }
  expect(await read()).toMatchObject({ total: 3, uncertain: 1, rows: [{ id: b }] })
  expect(await read({ page: '2' })).toMatchObject({ rows: [{ id: d }] })
  expect(await read({ page: '3' })).toMatchObject({ rows: [{ id: a, indicators: { revenue: { valueId: initial.valueId } } }] })
  // Mixed-unit R&D ties put the one-sided revenue interval ahead of the closed interval.
  const sort = 'rdExpense:desc,revenue:desc'
  const pages = await Promise.all([1, 2, 3].map(page => read({ sort, page: String(page) })))
  expect(pages.map(result => result.rows[0].id)).toEqual([d, b, a])
  const { limit: _limit, ...applied } = filter
  const params = new URLSearchParams({ year: '2024', basis: scope.basis, ...applied, sort,
    asOf: String(pages[0].asOf), columns: 'revenue,name' })
  const exportUrl = () => app.url(endpoint + '-export?' + params)
  const response = await fetch(exportUrl())
  expect(response.status).toBe(200)
  expect(response.headers.get('content-disposition')).toContain('attachment')
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await response.arrayBuffer())
  const rows = book.worksheets[0]!.getSheetValues().slice(1).map(row => (row as string[]).slice(1))
  expect(rows).toEqual([['营业收入', '企业名称'], ['≥ 11000 万元', '丁厂'],
    ['10000 至 12000 万元', '乙厂'], ['1 亿元', '甲厂']])
  expect(rows.slice(1).map(row => row[1])).toEqual(pages.map(result => result.rows[0].name))
  for (const invalid of ['name,name', 'unknown', '']) {
    params.set('columns', invalid)
    expect((await fetch(exportUrl())).status).toBe(400)
  }
  expect(await read({ district: '海曙区' })).toMatchObject({ total: 0, uncertain: 0 })
  expect(await read({ basis: '快报' })).toMatchObject({ total: 0 })
  expect(await read({ year: '2023' })).toMatchObject({ total: 0 })
  const changed = await report(a, 'revenue', { amount: '0', unit: '万元' }, initial.id)
  expect(await read()).toMatchObject({ total: 2 })
  const all = await read({ revenueMin: '0', limit: '25' })
  expect(all.rows.find((row: { id: number }) => row.id === a)).toMatchObject({ indicators: { revenue: { valueId: changed.valueId, amount: '0' } } })
  expect(all.rows.find((row: { id: number }) => row.id === e).indicators.rdExpense).toBeUndefined()
  const trace = await (await fetch(app.url('/api/economic-indicators/provenance?' + new URLSearchParams({
    year: '2024', basis: scope.basis, metric: 'revenue', enterpriseId: String(a) })))).json()
  expect(trace.history.map((h: {valueId: number}) => h.valueId)).toEqual([changed.valueId, initial.valueId])
})
