import { Workbook, Worksheet } from 'documonster/excel'
import { z } from 'zod'
import { usePostgresDirectoryDb } from '../../../../../db/postgresql/client'
import { displayRevenue } from '../../../lib/contracts'
import { labels, panoramaFields, titleLabels } from '../../../lib/panorama'
import { indicatorInput } from '../../utils/indicator-input'
import { panoramaInput } from '../../utils/panorama-input'
import { readPanoramaInSnapshot } from '../../utils/panorama-query'

defineRouteMeta({ openAPI: { tags: ['经济指标'], summary: '按综合查询条件和可见列顺序导出全部命中企业',
  parameters: [
    { in: 'query', name: 'year', required: true, schema: { type: 'integer' } },
    { in: 'query', name: 'basis', required: true, schema: { type: 'string' } },
    { in: 'query', name: 'district', schema: { type: 'string' } },
    { in: 'query', name: 'title', schema: { type: 'string' } },
    { in: 'query', name: 'revenueMin', schema: { type: 'string' } },
    { in: 'query', name: 'sort', description: '按优先级逗号分隔 field:asc 或 field:desc', schema: { type: 'string' } },
    { in: 'query', name: 'columns', required: true, description: '按显示顺序逗号分隔的字段名', schema: { type: 'string' } },
    { in: 'query', name: 'asOf', required: true, description: '列表返回的资格判断时点（毫秒）', schema: { type: 'integer' } },
  ], responses: { 200: { description: '企业综合查询 Excel 工作簿' } } } })

const params = panoramaInput.extend({
  columns: z.string().transform(s => s.split(',')).pipe(z.array(z.enum(panoramaFields)).min(1).max(panoramaFields.length))
    .refine(fields => new Set(fields).size === fields.length, '导出列重复。'),
  asOf: z.coerce.number().int().positive().max(8640000000000000),
})

export default defineEventHandler(async event => {
  const { columns, asOf, sort, ...conditions } = indicatorInput(params, getQuery(event))
  const { rows } = await usePostgresDirectoryDb().transaction(tx =>
    readPanoramaInSnapshot(tx, { ...conditions, sorts: sort ?? [] }, asOf, undefined, columns),
  { isolationLevel: 'repeatable read', accessMode: 'read only' })

  const book = Workbook.create()
  const sheet = Workbook.addWorksheet(book, '企业综合查询', { views: [{ state: 'frozen', ySplit: 1 }] })
  Worksheet.setColumns(sheet, columns.map(field => ({ header: labels[field], width: field === 'name' || field === 'titles' ? 38 : 24 })))
  for (const row of rows) {
    Worksheet.addRow(sheet, columns.map(field => {
      if (field === 'name' || field === 'uscc' || field === 'district') return row[field] ?? '—'
      if (field === 'titles') return row.titles.map(code => titleLabels[code]).join('、') || '暂无'
      const value = row.indicators[field]
      return value ? displayRevenue(value) : '未提供'
    }))
  }
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  setHeader(event, 'content-disposition', 'attachment; filename="enterprise-panorama-' + conditions.year + '.xlsx"')
  return Buffer.from(await Workbook.toBuffer(book))
})
