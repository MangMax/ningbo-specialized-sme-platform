import ExcelJS from 'exceljs'
import { createError } from 'h3'
import { eq } from 'drizzle-orm'
import { postgresLeadListExport, postgresLeadListVersion } from '../../../../db/postgresql/lead-tables'
import { TITLE_SEED } from '../../../../db/titles'
import { readPostgresEffectiveQualificationsBatch } from '../../../sme-roster/public'
import type { JobSpec, PostgresJobSpec } from '../../../core/server/public'
import type { LeadVersionDetail } from '../../lib/contracts'
import { LEAD_LIST_EXPORT, leadListExportInput } from '../../lib/export-contract'
import { readPostgresLeadVersionInSnapshot } from './postgres-version-reads'

function safeTextCell(value: string | null) {
  if (value === null || value === '') return ''
  return /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(value) ? `'${value}` : value
}

function exportFilename(version: LeadVersionDetail) {
  const cleanSeries = version.series.replace(/[\\/:*?"<>|\r\n]+/g, '-').trim() || `lead-list-${version.id}`
  return `${cleanSeries}-${version.acquiredOn}.xlsx`
}

const titleNames = new Map<string, string>(TITLE_SEED.map(title => [title.code, title.nameZh]))
const columns = [
  { header: '系列', width: 26, text: true },
  { header: '原件实收日期', width: 14, text: true },
  { header: '来源原件', width: 30, text: true },
  { header: '原件标签', width: 14, text: true },
  { header: '原表序号', width: 10, text: false },
  { header: '企业名称', width: 32, text: true },
  { header: '统一社会信用代码', width: 22, text: true },
  { header: '区县', width: 12, text: true },
  { header: '备注', width: 24, text: true },
  { header: '基础库企业编号', width: 16, text: false },
  { header: '有效称号', width: 34, text: true },
] as const

function qualificationNames(effective: readonly { titleCode: string }[]) {
  return effective.map(item => titleNames.get(item.titleCode) ?? item.titleCode).join('、')
}

function linkedEnterprises(version: LeadVersionDetail) {
  return new Set(version.rows.flatMap(row => row.enterpriseId === null ? [] : [row.enterpriseId]))
}

async function exportContent(version: LeadVersionDetail, qualifications: Map<number, string>) {
  const workbook = new ExcelJS.Workbook()
  workbook.created = new Date()
  const sheet = workbook.addWorksheet('线索名单', {
    views: [{ state: 'frozen', ySplit: 1 }],
  })
  sheet.columns = columns.map(column => ({ header: column.header, width: column.width }))
  const headerRow = sheet.getRow(1)
  headerRow.font = { bold: true }
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } }
  headerRow.alignment = { vertical: 'middle' }
  headerRow.height = 22

  const sources = new Map(version.sources.map(source => [source.id, source]))
  for (const row of version.rows) {
    const source = sources.get(row.sourceId)!
    const added = sheet.addRow([
      safeTextCell(version.series),
      safeTextCell(source.acquiredOn),
      safeTextCell(source.fileName),
      safeTextCell(source.sourceLabel),
      row.rowNumber,
      safeTextCell(row.name),
      safeTextCell(row.uscc),
      safeTextCell(row.district),
      safeTextCell(row.note),
      row.enterpriseId ?? '',
      row.enterpriseId === null ? '' : safeTextCell(qualifications.get(row.enterpriseId) ?? ''),
    ])
    for (let index = 0; index < columns.length; index++) {
      if (columns[index]!.text) added.getCell(index + 1).numFmt = '@'
    }
  }
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(1, version.rows.length + 1), column: columns.length } }
  const buffer = await workbook.xlsx.writeBuffer()
  return Buffer.from(buffer).toString('base64')
}

function exportResult(version: LeadVersionDetail, asOf: number, jobId: string) {
  return {
    versionId: version.id,
    rowCount: version.rows.length,
    filename: exportFilename(version),
    asOf: new Date(asOf).toISOString(),
    downloadUrl: `/api/lead-lists/exports/${jobId}/download`,
  }
}

const postgresExport: PostgresJobSpec = {
  async prepare(tx, params) {
    const rows = await tx.select({ id: postgresLeadListVersion.id }).from(postgresLeadListVersion)
      .where(eq(postgresLeadListVersion.id, Number(params.versionId)))
    if (!rows.length) throw createError({ statusCode: 404, message: '名单版本不存在' })
  },
  async run(ctx, params) {
    if (await ctx.cancelled()) return { cancelled: true, result: null }
    const asOf = Date.now()
    const { version, qualifications } = await ctx.db.transaction(async tx => {
      const version = await readPostgresLeadVersionInSnapshot(tx, Number(params.versionId))
      const effective = await readPostgresEffectiveQualificationsBatch(tx, [...linkedEnterprises(version)], asOf)
      const qualifications = new Map([...effective].map(([id, titles]) => [id, qualificationNames(titles)]))
      return { version, qualifications }
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
    const content = await exportContent(version, qualifications)
    if (await ctx.cancelled()) return { cancelled: true, result: null }
    await ctx.db.insert(postgresLeadListExport).values({ jobId: ctx.jobId, versionId: version.id, content })
      .onConflictDoUpdate({ target: postgresLeadListExport.jobId, set: { content } })
    return { result: exportResult(version, asOf, ctx.jobId) }
  },
}

export const leadListVersionExport = {
  kind: LEAD_LIST_EXPORT,
  status: 'ready',
  summary: '导出名单版本',
  maxPending: 4,
  deduplicateRequest: true,
  paramsHint: 'versionId 为名单版本编号，clientRequestId 为请求 UUID',
  parse(raw) {
    const result = leadListExportInput.safeParse(raw)
    return result.success ? { ok: true, params: result.data } : { ok: false, message: '需要有效的版本编号和请求 UUID' }
  },
  postgres: postgresExport,
} satisfies JobSpec
