import { Address, Cell, Workbook, Worksheet } from 'documonster/excel'
import { createError } from 'h3'
import { metrics, metricLabels, type Metric } from '../../lib/metrics'
import type { WorkbookCell, WorkbookColumn, WorkbookMapping } from '../../lib/workbook'

const names = ['企业名称', '公司名称']
const codes = ['统一社会信用代码', '信用代码', '统代']
const aliases: Record<Metric, string[]> = {
  revenue: ['营收'], mainRevenue: [], rdStaff: ['研发人数'], assets: [], rdExpense: [],
  rdRatio: ['研发占比', '研发费用占比'],
}
function infer(header: string) {
  const hits = new Set<Metric>()
  let remaining = header
  const terms = metrics.flatMap(metric => [metricLabels[metric], ...aliases[metric]].map(word => ({ metric, word })))
    .sort((a, b) => b.word.length - a.word.length)
  for (const { metric, word } of terms) {
    if (!remaining.includes(word)) continue
    hits.add(metric)
    remaining = remaining.replaceAll(word, '')
  }
  const years = [...new Set(header.match(/(?<!\d)[12]\d{3}(?!\d)/g))]
  const units = [...new Set(header.replace(/人员数|人数/g, '').match(/亿元|万元|元|人|%/g))]
  return { metric: hits.size === 1 ? [...hits][0]! : null, year: years.length === 1 ? Number(years[0]) : null,
    unit: units.length === 1 ? units[0]! : '' }
}
export async function workbookRows(input: Uint8Array, mapping: WorkbookMapping) {
  const book = await Workbook.read(Workbook.create(), input).catch(() => { throw createError({ statusCode: 400, message: '无法读取 XLSX 原件。' }) })
  const sheets = Workbook.getWorksheets(book)
  const sheet = mapping.sheet ? sheets.find(s => Worksheet.getName(s) === mapping.sheet) : sheets[0]
  if (!sheet) throw createError({ statusCode: 400, message: '未找到所选工作表。' })
  const sheetName = Worksheet.getName(sheet)
  const headerRow = mapping.headerRow ?? 1
  const headers = Array.from({ length: Worksheet.columnCount(sheet) }, (_, i) => Cell.getText(sheet, headerRow, i + 1).trim())
  if (!headers.some(Boolean)) {
    return { sheets: sheets.map(Worksheet.getName), sheet: sheetName, headings: [], columns: [], cells: [],
      identityIssue: sheetName + '第 ' + headerRow + ' 行没有表头，请核对工作表或表头行号。' }
  }
  let identityIssue = ''
  const identityColumn = (labels: string[], chosen?: string) => {
    if (chosen && Address.decodeCol(chosen) < headers.length) return Address.decodeCol(chosen) + 1
    if (chosen) identityIssue = '指定的身份列超出工作表范围。'
    const matches = headers.flatMap((header, i) => labels.includes(header) ? [i + 1] : [])
    if (matches.length > 1) identityIssue = '身份列表头重复，请指定' + labels[0] + '所在列。'
    return matches[0]
  }
  const nameCol = identityColumn(names, mapping.nameColumn)
  const codeCol = identityColumn(codes, mapping.usccColumn)
  if (nameCol && nameCol === codeCol) identityIssue = '企业名称与信用代码须使用不同列。'
  const headings = headers.map((header, index) => ({ column: Address.encodeCol(index), header }))
  const columns: WorkbookColumn[] = []
  const cells: WorkbookCell[] = []
  headers.forEach((header, index) => {
    if (index + 1 === nameCol || index + 1 === codeCol) return
    const column = Address.encodeCol(index)
    const override = mapping.columns?.[column]
    const inferred = infer(header.normalize('NFKC'))
    columns.push({ column, header, ...inferred, ...override, metric: override?.metric === 'skip' ? null : override?.metric ?? inferred.metric })
  })
  Worksheet.eachRow(sheet, (_, row) => {
    if (row <= headerRow) return
    const read = (column?: number) => column ? Cell.getText(sheet, row, column).trim() : ''
    const name = read(nameCol), uscc = read(codeCol)
    for (const column of columns) {
      if (mapping.columns?.[column.column]?.metric === 'skip') continue
      const index = Address.decodeCol(column.column) + 1
      const formula = Cell.getFormula(sheet, row, index)
      const value = formula ? Cell.getResult(sheet, row, index) : Cell.getValue(sheet, row, index)
      let originalValue = read(index) || (formula ? '=' + formula : '')
      if (!originalValue) continue
      const format = Cell.getNumFmt(sheet, row, index)
      const formatCode = typeof format === 'string' ? format : format?.formatCode
      if (typeof value === 'number' && formatCode?.includes('%')) {
        originalValue = String(Number((value * 100).toPrecision(15))) + '%'
      }
      cells.push({ row, column: column.column, name, uscc, originalValue, locator: sheetName + '!' + column.column + row })
    }
  })
  return { headings, identityIssue, sheets: sheets.map(Worksheet.getName), sheet: sheetName, columns, cells }
}
