import { createReadStream, createWriteStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { finished, pipeline } from 'node:stream/promises'
import { Workbook, Worksheet } from 'documonster/excel'
import { z } from 'zod'
import { usePostgresDirectoryDb } from '../../../../../db/postgresql/client'
import { displayRevenue } from '../../../lib/contracts'
import { labels, panoramaFields, panoramaYears } from '../../../lib/panorama'
import { dailyStatistics } from '../../utils/daily-statistics'
import { indicatorInput } from '../../utils/indicator-input'
import { panoramaInput } from '../../utils/panorama-input'
import { readPanoramaInSnapshot } from '../../utils/panorama-query'

defineRouteMeta({ openAPI: { tags: ['经济指标'], summary: '按综合查询条件导出可见列或日常统计',
  parameters: [
    { in: 'query', name: 'year', required: true, schema: { type: 'integer' } },
    { in: 'query', name: 'basis', required: true, schema: { type: 'string' } },
    { in: 'query', name: 'filter', description: '字段条件组 JSON。mode 为 all（且）或 any（或），rules 可同时包含字段条件和嵌套条件组。表达式条件使用 field=expression、op=eq，value 支持年度字段、四则运算、比较、且、或与括号。', schema: { type: 'string' } },
    { in: 'query', name: 'district', schema: { type: 'string' } },
    { in: 'query', name: 'revenueMin', schema: { type: 'string' } },
    { in: 'query', name: 'sort', description: '按优先级逗号分隔 field:asc 或 field:desc', schema: { type: 'string' } },
    { in: 'query', name: 'report', description: '日常统计传 daily，省略时须提供 columns', schema: { type: 'string', enum: ['daily'] } },
    { in: 'query', name: 'columns', description: '按显示顺序逗号分隔的字段名', schema: { type: 'string' } },
  ], responses: {
    200: { description: '企业综合查询 Excel 工作簿' },
    422: { description: '日常统计包含超长文本或不支持的字符，未生成文件。' },
  } } })

const dailyParams = panoramaInput.extend({ report: z.literal('daily') })
const params = panoramaInput.extend({
  columns: z.string().transform(s => s.split(',')).pipe(z.array(z.enum(panoramaFields)).min(1).max(panoramaFields.length))
    .refine(fields => new Set(fields).size === fields.length, '导出列重复。'),
})

export default defineEventHandler(async event => {
  const query = getQuery(event)
  if (query.report !== undefined) {
    const { report, sort, ...conditions } = indicatorInput(dailyParams, query)
    const dir = await mkdtemp(join(tmpdir(), 'daily-statistics-'))
    const path = join(dir, 'daily.xlsx')
    const response = event.node.res
    const controller = new AbortController()
    const cancel = () => controller.abort()
    response.once('close', cancel)
    try {
      if (response.destroyed) return
      const stream = createWriteStream(path, { mode: 0o600, signal: controller.signal })
      const closed = finished(stream).catch((error: Error) => error)
      try {
        await usePostgresDirectoryDb().transaction(tx =>
          dailyStatistics(tx, { ...conditions, sorts: sort ?? [] }, stream),
        { isolationLevel: 'repeatable read', accessMode: 'read only' })
      } finally {
        stream.destroy()
        await closed
      }
      if (stream.errored) throw stream.errored
      if (response.destroyed) return
      setHeader(event, 'content-length', String((await stat(path)).size))
      setHeader(event, 'cache-control', 'private, no-store')
      setHeader(event, 'content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      setHeader(event, 'content-disposition', 'attachment; filename="' + report + '-' + conditions.year + '.xlsx"')
      await pipeline(createReadStream(path), response)
    } catch (error) {
      if (!response.destroyed) throw error
    } finally {
      response.off('close', cancel)
      await rm(dir, { recursive: true, force: true })
    }
    return
  }
  const { columns, sort, ...conditions } = indicatorInput(params, query)
  const { rows } = await usePostgresDirectoryDb().transaction(tx =>
    readPanoramaInSnapshot(tx, { ...conditions, sorts: sort ?? [] }, undefined, columns),
  { isolationLevel: 'repeatable read', accessMode: 'read only' })

  const book = Workbook.create()
  const sheet = Workbook.addWorksheet(book, '企业综合查询', { views: [{ state: 'frozen', ySplit: 1 }] })
  const years = panoramaYears(conditions.year)
  const fields = columns.flatMap((field): { field: typeof columns[number]; year?: number }[] =>
    field === 'name' || field === 'district' || field === 'uscc' ? [{ field }] : years.map(year => ({ field, year })))
  Worksheet.setColumns(sheet, fields.map(({ field, year }) => ({
    header: year === undefined ? labels[field] : labels[field] + ' ' + year + '年', width: field === 'name' ? 38 : 24,
  })))
  for (const row of rows) {
    Worksheet.addRow(sheet, fields.map(({ field, year }) => {
      if (field === 'name' || field === 'uscc' || field === 'district') return row[field] ?? '—'
      return row.annual[field]?.[year!]?.map(value => displayRevenue(value) + '（' + value.basis + '）').join('；') || '未提供'
    }))
  }
  setHeader(event, 'cache-control', 'private, no-store')
  setHeader(event, 'content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  setHeader(event, 'content-disposition', 'attachment; filename="enterprise-panorama-' + conditions.year + '.xlsx"')
  return Buffer.from(await Workbook.toBuffer(book))
})
