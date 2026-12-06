import ExcelJS from 'exceljs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { qualificationExportFixture } from '../../roster/current-export/fixtures/qualification-export'

const app = qualificationExportFixture()
const endpoint = '/api/economic-indicators/panorama'
const scope = { year: 2024, basis: '年度实绩' }
const query = (parameters = {}) => fetch(app.url(endpoint + '?' + new URLSearchParams({ year: '2024', basis: scope.basis, ...parameters })), { headers: app.headers })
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

it('filters annual revenue across the entire district before ranking tied and mixed-unit expenses', async () => {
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
  for (const [year, basis] of [[2021, '年度实绩'], [2025, '预测'], [2025, '修订预测'], [2026, '预测']] as const) {
    const material = await post('materials', { ...scope, year, basis, enterpriseId: a, material: '年度材料',
      values: [{ metric: 'revenue', locator: 'C1', unit: '万元', amount: String(year) }] })
    await post('adoptions', { valueId: material.values[0].id, predecessorId: null, actor: '经办人', reason: '核实' })
  }
  const filter = { district: '鄞州区', revenueMin: '10000', sort: 'rdExpense:desc', limit: '1' }
  async function read(extra = {}) {
    const response = await query({ ...filter, ...extra })
    expect(response.status).toBe(200)
    return response.json()
  }
  expect(await read()).toMatchObject({ total: 4, uncertain: 1, rows: [{ id: b }] })
  expect(await read({ page: '2' })).toMatchObject({ rows: [{ id: d }] })
  expect(await read({ page: '3' })).toMatchObject({ rows: [{ id: a, indicators: { revenue: { valueId: initial.valueId } } }] })
  // Mixed-unit R&D ties put the one-sided revenue interval ahead of the closed interval.
  const sort = 'rdExpense:desc,revenue:desc'
  const pages = await Promise.all([1, 2, 3, 4].map(page => read({ sort, page: String(page) })))
  expect(pages.map(result => result.rows[0].id)).toEqual([d, b, a, expired.enterprise.id])
  const { limit: _limit, ...applied } = filter
  const params = new URLSearchParams({ year: '2024', basis: scope.basis, ...applied, sort,
    columns: 'revenue,name' })
  const exportUrl = () => app.url(endpoint + '-export?' + params)
  const response = await fetch(exportUrl(), { headers: app.headers })
  expect(response.status).toBe(200)
  expect(response.headers.get('content-disposition')).toContain('attachment')
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await response.arrayBuffer())
  const rows = book.worksheets[0]!.getSheetValues().slice(1).map(row => (row as string[]).slice(1))
  expect(rows[0]).toEqual(['营业收入 2021年','营业收入 2022年','营业收入 2023年','营业收入 2024年','营业收入 2025年','企业名称'])
  expect(rows.slice(1).map(row => row[3])).toEqual(['≥ 11000 万元','10000 至 12000 万元','1 亿元','2 亿元'].map(v => v + '（年度实绩）'))
  expect(rows.slice(1).map(row => row[5])).toEqual(pages.map(result => result.rows[0].name))
  const series = pages[2].rows[0].annual.revenue
  expect(Object.keys(series)).toEqual(['2021','2024','2025'])
  expect(series[2025].map((v: { basis: string }) => v.basis).sort()).toEqual(['修订预测','预测'].sort())
  expect(rows[3]![0]).toBe('2021 万元（年度实绩）')
  expect(rows[3]![4]).toContain('2025 万元（预测）')
  for (const invalid of ['name,name', 'titles', 'unknown', '']) {
    params.set('columns', invalid)
    expect((await fetch(exportUrl(), { headers: app.headers })).status).toBe(400)
  }
  expect(await read({ district: '海曙区' })).toMatchObject({ total: 0, uncertain: 0 })
  expect(await read({ basis: '快报' })).toMatchObject({ total: 0 })
  expect(await read({ year: '2023' })).toMatchObject({ total: 0 })
  const changed = await report(a, 'revenue', { amount: '0', unit: '万元' }, initial.id)
  expect(await read()).toMatchObject({ total: 3 })
  const all = await read({ revenueMin: '0', limit: '25' })
  expect(all.rows.find((row: { id: number }) => row.id === a)).toMatchObject({ indicators: { revenue: { valueId: changed.valueId, amount: '0' } } })
  expect(all.rows.find((row: { id: number }) => row.id === e).indicators.rdExpense).toBeUndefined()
  const trace = await (await fetch(app.url('/api/economic-indicators/provenance?' + new URLSearchParams({
    year: '2024', basis: scope.basis, metric: 'revenue', enterpriseId: String(a) })), { headers: app.headers })).json()
  expect(trace.history.map((h: {valueId: number}) => h.valueId)).toEqual([changed.valueId, initial.valueId])
})

it('orders all matches by descending expense, ascending revenue and stable enterprise ID before paging', async () => {
  const ids: number[] = []
  for (const [name, expense, revenue] of [
    ['同费高营收', '5', '40'], ['同费低营收甲', '5', '20'], ['低费企业', '1', '10'], ['同费低营收乙', '5', '20'],
  ] as const) {
    const { enterprise } = await app.candidate(name)
    ids.push(enterprise.id)
    const material = await post('materials', { ...scope, enterpriseId: enterprise.id, basis: '排序核对', material: '审计附表', values: [
      { metric: 'rdExpense', locator: 'C5', unit: '万元', amount: expense },
      { metric: 'revenue', locator: 'C6', unit: '万元', amount: revenue },
    ] })
    for (const value of material.values) await post('adoptions', { valueId: value.id, predecessorId: null, actor: '甲', reason: '核实' })
  }
  for (const [page, expected] of [[1, [ids[1], ids[3]]], [2, [ids[0], ids[2]]]] as const) {
    const response = await query({ basis: '排序核对', sort: 'rdExpense:desc,revenue:asc', revenueMin: '0', page: String(page), limit: '2' })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.total).toBe(4)
    expect(result.rows.map((r: { id: number }) => r.id)).toEqual(expected)
  }
})

it('distinguishes an upper-only interval ending below the threshold from one touching it', async () => {
  const { enterprise } = await app.candidate('上界核对企业')
  const material = await post('materials', { ...scope, enterpriseId: enterprise.id, basis: '上界核对', material: '收入说明',
    values: [{ metric: 'revenue', upper: '10000', unit: '元', locator: '第3页' }] })
  await post('adoptions', { valueId: material.values[0].id, predecessorId: null, actor: '乙', reason: '核实' })
  for (const [min, uncertain] of [['0.99', 1], ['1', 1], ['1.01', 0]] as const) {
    const response = await query({ basis: '上界核对', revenueMin: min })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ total: 0, uncertain, rows: [] })
  }
})

it.each(['unknown:asc', 'rdExpense:sideways', 'revenue:asc,revenue:desc', 'rdExpense:desc,wrong:asc'])(
  'rejects the entire invalid sort specification %s', async sort => {
    expect((await query({ sort })).status).toBe(400)
  })

it('omits qualification data and rejects a qualification filter', async () => {
  const response = await query()
  expect(response.status).toBe(200)
  const { rows } = await response.json()
  expect(rows.length).toBeGreaterThan(0)
  for (const row of rows) expect(row).not.toHaveProperty('titles')
  expect((await query({ title: 'specialized_sme' })).status).toBe(400)
})

it('applies typed and/or rules before pagination and workbook export', async () => {
  const rules = [
    { field: 'name', op: 'contains', value: '乙厂' },
    { field: 'revenue@0', op: 'gte', value: '10000' },
  ]
  const filter = (mode: string) => JSON.stringify({ mode, rules })
  const all = await (await query({ filter: filter('all') })).json()
  expect(all.rows.map((r: { name: string }) => r.name)).toEqual(['乙厂'])
  const any = await (await query({ filter: filter('any'), limit: '1', page: '2' })).json()
  expect(any.total).toBe(3)
  expect(any.rows[0].name).toBe('丁厂')
  const params = new URLSearchParams({ year: '2024', basis: scope.basis, columns: 'name', filter: filter('any') })
  const res = await fetch(app.url(endpoint + '-export?' + params), { headers: app.headers })
  expect(res.status).toBe(200)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await res.arrayBuffer())
  expect(book.worksheets[0]!.getColumn(1).values.slice(1)).toEqual(['企业名称', '乙厂', '丁厂', '已到期企业'])
  expect((await query({ filter: JSON.stringify({ mode: 'all', rules: [{ field: 'name', op: 'gte', value: '1' }] }) })).status).toBe(400)
})

it('evaluates grouped arithmetic, missing operands and zero divisors before paging and export', async () => {
  const a = (await app.candidate('表达式样本甲')).enterprise.id
  const b = (await app.candidate('表达式样本乙')).enterprise.id
  const c = (await app.candidate('表达式样本丙')).enterprise.id
  await report(a, 'revenue', { amount: '120000', unit: '元' })
  await report(b, 'revenue', { amount: '0', unit: '万元' })
  await report(c, 'revenue', { lower: '10', upper: '20', unit: '万元' })
  const filter = (value: string) => JSON.stringify({ mode: 'all', rules: [
    { field: 'name', op: 'contains', value: '表达式样本' }, { field: 'expression', op: 'eq', value },
  ] })
  const expression = '([营业收入 2024 年] + 3 * 2 = 18 且 (20 - 2) / 3 = 6) 或 [企业名称] = "表达式样本乙"'
  const response = await query({ filter: filter(expression), limit: '1', page: '2' })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ total: 2, rows: [{ id: b }] })
  const onlyExact = await query({ filter: filter('12 / [营业收入 2024 年] = 1 或 [研发费用 2024 年] > 0') })
  expect(await onlyExact.json()).toMatchObject({ total: 1, rows: [{ id: a }] })
  for (const invalid of ['[未知字段] > 0', '1 + 2', '[区县] * 2 > 0', '(1 = 1 或 )']) {
    expect((await query({ filter: filter(invalid) })).status).toBe(400)
  }
  const params = new URLSearchParams({ year: '2024', basis: scope.basis, columns: 'name', filter: filter(expression) })
  const download = await fetch(app.url(endpoint + '-export?' + params), { headers: app.headers })
  expect(download.status).toBe(200)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await download.arrayBuffer())
  expect(book.worksheets[0]!.getColumn(1).values.slice(1)).toEqual(['企业名称', '表达式样本甲', '表达式样本乙'])
})

it('combines nested field groups and formulas before pagination and full export', async () => {
  for (const [suffix, revenue] of [['甲', '500'], ['乙', '100'], ['丙', '50'], ['丁', '120']] as const) {
    const { enterprise } = await app.candidate('嵌套组' + suffix)
    await report(enterprise.id, 'revenue', { amount: revenue, unit: '万元' })
  }
  const filter = JSON.stringify({ mode: 'all', rules: [
    { field: 'name', op: 'contains', value: '嵌套组' },
    { mode: 'any', rules: [
      { mode: 'all', rules: [
        { field: 'revenue@0', op: 'gt', value: '100' },
        { field: 'revenue@0', op: 'lt', value: '500' },
      ] },
      { field: 'expression', op: 'eq', value: '[营业收入 2024 年] * 2 = 100' },
    ] },
  ] })
  const response = await query({ filter, sort: 'revenue@0:asc', page: '2', limit: '1' })
  expect(response.status, await response.clone().text()).toBe(200)
  expect(await response.json()).toMatchObject({ total: 2, rows: [{ name: '嵌套组丁' }] })

  const params = new URLSearchParams({ year: '2024', basis: scope.basis, columns: 'name', filter, sort: 'revenue@0:asc' })
  const download = await fetch(app.url(endpoint + '-export?' + params), { headers: app.headers })
  expect(download.status).toBe(200)
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await download.arrayBuffer())
  expect(book.worksheets[0]!.getColumn(1).values.slice(1)).toEqual(['企业名称', '嵌套组丙', '嵌套组丁'])
})

it('rejects empty, oversized and excessively deep condition groups', async () => {
  const condition = { field: 'name', op: 'eq', value: '甲厂' }
  const all = (rules: object[]) => ({ mode: 'all', rules })
  let deep: object = condition
  for (let i = 0; i < 25; i++) deep = all([deep])
  for (const invalid of [all([all([])]), all([all(Array(24).fill(condition)), condition]), deep]) {
    expect((await query({ filter: JSON.stringify(invalid) })).status).toBe(400)
  }
})
