import { workbookAmounts, differsFromAdopted } from "../../../layers/economic-indicators/lib/workbook-amounts"
import { Workbook, Worksheet } from 'documonster/excel'
import { expect, it } from 'vitest'
import { workbookRows } from '../../../layers/economic-indicators/server/utils/indicator-workbook'

it('locates horizontal values and identifies incomplete headers without guessing their year or units', async () => {
  const book = Workbook.create()
  const sheet = Workbook.addWorksheet(book, '年报')
  Worksheet.addRows(sheet, [['企业名称', '2024年营业收入（万元）', '研发人员数'], [], ['海潮', '0', 3]])
  const result = await workbookRows(await Workbook.toBuffer(book), {})
  expect(result.columns).toMatchObject([{ column: 'B', metric: 'revenue', year: 2024, unit: '万元' },
    { column: 'C', metric: 'rdStaff', year: null, unit: '' }])
  expect(result.cells).toMatchObject([{ locator: '年报!B3', name: '海潮', originalValue: '0' }, { locator: '年报!C3', originalValue: '3' }])
})

it('distinguishes a ratio from its operand names and retains unmapped columns containing values', async () => {
  const book = Workbook.create()
  Worksheet.addRows(Workbook.addWorksheet(book, '决算'), [
    ['企业名称', '2024研发费用占营收比重（%）'], ['海潮', '3.21%', 15],
  ])
  const result = await workbookRows(await Workbook.toBuffer(book), {})
  expect(result.columns).toMatchObject([{ metric: 'rdRatio', unit: '%' }, { metric: null, header: '' }])
  expect(result.cells.map(c => c.locator)).toEqual(['决算!B2', '决算!C2'])
})

it('maps nonstandard identity headings and keeps the exact worksheet and header offset', async () => {
  const book = Workbook.create()
  Worksheet.addRows(Workbook.addWorksheet(book, '说明'), [['资料目录']])
  Worksheet.addRows(Workbook.addWorksheet(book, '明细'), [['填表说明'], ['主体', '编号', '2025营收（元）'], ['海潮', '00123', 8]])
  const result = await workbookRows(await Workbook.toBuffer(book), { sheet: '明细', headerRow: 2, nameColumn: 'A', usccColumn: 'B' })
  expect(result.cells).toMatchObject([{ name: '海潮', uscc: '00123', locator: '明细!C3' }])
})

it('locates an empty or out-of-range header row without treating following rows as indicator values', async () => {
  const book = Workbook.create()
  Worksheet.addRows(Workbook.addWorksheet(book, '年报'), [[], ['企业名称', '2024年营业收入（万元）'], ['海潮', '1,234.00']])
  const data = await Workbook.toBuffer(book)
  for (const headerRow of [1, 8]) {
    const preview = await workbookRows(data, { headerRow })
    expect(preview.identityIssue).toContain('年报第 ' + headerRow + ' 行没有表头')
    expect(preview.cells).toEqual([])
  }
})

it('compares grouped decimal amounts and range bounds at their reported unit scale without rounding', () => {
  expect(workbookAmounts('1，234.50 至 2,000.01', '万元')).toEqual({ lower: '1234.50', upper: '2000.01' })
  expect(workbookAmounts('1,23.00', '元')).toEqual({ amount: '1,23.00' })
  expect(differsFromAdopted({ amount: '1234.50', unit: '万元' }, { amount: '12345000', unit: '元' })).toBe(false)
  expect(differsFromAdopted({ amount: '9007199254740992.01', unit: '元' }, { amount: '9007199254740992.02', unit: '元' })).toBe(true)
})
