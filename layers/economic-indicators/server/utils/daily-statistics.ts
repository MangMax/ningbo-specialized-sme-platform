import { once } from 'node:events'
import type { Writable } from 'node:stream'
import { createError } from 'h3'
import { legacyEnterpriseOwners, legacyEnterpriseUscc } from '../../../core/server/public'
import { Stream } from 'documonster/excel'
import { and, eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { enterprise, enterpriseAddress, enterpriseDirectory, enterpriseIndustry, enterpriseRegion } from '../../../../db/postgresql/enterprise-tables'
import { readLatestCultivation, type LatestCultivation } from '../../../cultivation/server/public'
import { readPostgresEffectiveQualificationsBatch, type EffectiveQualification, type PostgresQualificationTransaction } from '../../../sme-roster/public'
import { displayRevenue } from '../../lib/contracts'
import { metricLabels, metrics } from '../../lib/metrics'
import { panoramaYears, type PanoramaConditions } from '../../lib/panorama'
import { sourceMetricLabels } from '../../lib/source-metrics'
import { readPanoramaInSnapshot } from './panorama-query'
import { latestObservations, observationAttribution, observationFields } from './source-observations'

const titles = {
  little_giant: '专精特新“小巨人”企业', specialized_sme: '专精特新中小企业', innovative_sme: '创新型中小企业',
} satisfies Record<EffectiveQualification['titleCode'], string>
const rounds = [1, 2, 3]
const roundLabels = ['辅导时间', '存在问题', '下一步辅导建议', '承办人意见', '处室意见']

function mentoring(application?: LatestCultivation) {
  return rounds.flatMap(number => {
    const round = application?.rounds.find(r => r.roundNumber === number)
    return [round?.conductedAt, round?.issueDescription, round?.nextStepSuggestion, round?.organizerOpinion, round?.departmentOpinion]
  })
}

const sourceHeaders = observationFields.map(({ metric, year, unit, basis, locator, interval }) => {
  // The two main revenue series have no approved precedence or equivalence.
  const origin = metric === 'mainRevenue' ? ' · ' + locator : ''
  return `旧源观察 · ${year}年${sourceMetricLabels[metric]}${interval ? '区间' : ''}（${unit}，${basis}）${origin}`
})

function observationCell(raw: string | null | undefined, interval: boolean) {
  if (!raw || interval || !/^-?(0|[1-9]\d*)(\.\d+)?$/.test(raw)) return raw
  // Keep exact text beyond Excel's 15 significant digits and exponent range.
  if (raw.replace(/[-.]/g, '').replace(/^0+/, '').length > 15 || raw.length > 300) return raw
  return Number(raw)
}

async function profiles(tx: NodePgDatabase, ids: number[]) {
  const rows = await tx.select({
    id: enterprise.id, township: enterpriseRegion.name, industry: enterpriseDirectory.industryCode,
    industryName: enterpriseIndustry.name, registered: enterpriseAddress.address,
  }).from(enterprise)
    .leftJoin(enterpriseDirectory, eq(enterprise.id, enterpriseDirectory.enterpriseId))
    .leftJoin(enterpriseRegion, eq(enterpriseRegion.code, enterpriseDirectory.townshipCode))
    .leftJoin(enterpriseIndustry, eq(enterpriseIndustry.code, enterpriseDirectory.industryCode))
    .leftJoin(enterpriseAddress, and(eq(enterpriseAddress.enterpriseId, enterprise.id), eq(enterpriseAddress.kind, 'registered')))
    .where(inArray(enterprise.id, ids))
  return new Map(rows.map(row => [row.id, row]))
}

function columnName(index: number): string {
  return (index > 26 ? columnName(Math.floor((index - 1) / 26)) : '') + String.fromCharCode(65 + (index - 1) % 26)
}

export async function dailyStatistics(tx: PostgresQualificationTransaction, query: PanoramaConditions, stream: Writable) {
  const asOf = Date.now()
  const years = panoramaYears(query.year)
  const headers = [
    '企业名称', '统一社会信用代码', '企业编号', '区县', '乡镇街道', '行业代码', '行业名称', '注册地址',
    '当前有效资格', '资格支撑关系（资格 ← 支撑称号）',
    ...metrics.flatMap(metric => years.map(year => `本地采用 · ${year}年${metricLabels[metric]}（含口径）`)),
    ...sourceHeaders, '最新申报年度', ...rounds.flatMap(n => roundLabels.map(label => label + '（第' + n + '轮）')),
  ]
  const book = new Stream.WorkbookWriter({ stream, useStyles: true, useSharedStrings: false, trueStreaming: true })
  const sheet = book.addWorksheet('日常统计', { views: [{ state: 'frozen', xSplit: 2, ySplit: 1, topLeftCell: 'C2' }] })
  sheet.columns = headers.map((label, i) => ({ width: i === 0 || i >= headers.length - 15 ? 40 : Math.max(22, Math.min(42, label.length * 2)) }))
  const header = sheet.addRow(headers)
  header.height = 60
  Stream.setRowFont(header, { bold: true, color: { argb: 'FFFFFFFF' } })
  Stream.setRowFill(header, { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF204A68' } })
  Stream.setRowAlignment(header, { wrapText: true, vertical: 'middle' })
  Stream.commitRow(header)

  let owners: Map<string, Set<number>> | undefined
  const { total } = await readPanoramaInSnapshot(tx, query, undefined, undefined, async rows => {
    if (stream.errored) throw stream.errored
    const ids = rows.map(row => row.id)
    const directory = await profiles(tx, ids)
    const qualifications = await readPostgresEffectiveQualificationsBatch(tx, ids, asOf)
    const applications = await readLatestCultivation(tx, ids)
    const codes = new Map(rows.map(row => [row.id, legacyEnterpriseUscc(row.uscc).code]))
    const observations = new Map<number, Map<string, string | null>>()
    for (const entry of await latestObservations(tx, ids)) {
      owners ??= await legacyEnterpriseOwners(tx)
      if (observationAttribution(owners, entry.enterpriseId, codes.get(entry.enterpriseId)!, entry.sourceUscc) !== 'current') continue
      const values = observations.get(entry.enterpriseId) ?? new Map<string, string | null>()
      values.set(entry.locator, entry.originalValue)
      observations.set(entry.enterpriseId, values)
    }
    for (const row of rows) {
      if (stream.errored) throw stream.errored
      if (stream.writableNeedDrain) await once(stream, 'drain')
      const profile = directory.get(row.id)
      const effective = qualifications.get(row.id) ?? []
      const application = applications.get(row.id)
      const source = observations.get(row.id)
      const cells = [
        row.name, row.uscc, String(row.id), row.district, profile?.township, profile?.industry, profile?.industryName, profile?.registered,
        effective.map(q => titles[q.titleCode]).join('；') || null,
        effective.flatMap(q => q.supportingTitle ? [titles[q.titleCode] + ' ← ' + titles[q.supportingTitle]] : []).join('；') || null,
        ...metrics.flatMap(metric => years.map(year => row.annual[metric]?.[year]?.map(v => displayRevenue(v) + '（' + v.basis + '）').join('；'))),
        ...observationFields.map(field => observationCell(source?.get(field.locator), field.interval)),
        application?.declareYear, ...mentoring(application),
      ]
      // The writer silently discards characters forbidden in XML 1.0. Reject
      // the report before sending headers rather than publishing changed text.
      const invalid = cells.findIndex(value => typeof value === 'string'
        && (value.length > 32767 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/u.test(value)))
      if (invalid >= 0) throw createError({
        statusCode: 422,
        message: '“' + headers[invalid] + '”含超长文本或不支持的字符，无法完整写入 Excel。',
      })
      const record = sheet.addRow(cells.map(value => value ?? null))
      Stream.commitRow(record)
    }
  })
  sheet.autoFilter = 'A1:' + columnName(headers.length) + (total + 1)
  sheet.commit()
  await book.commit()
}
