import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'
import { enterprise, enterpriseDirectory, enterpriseMerge, enterpriseRegion } from '../../../../db/postgresql/enterprise-tables'
import { indicatorAdoption as ad, indicatorValue as val } from '../../../../db/postgresql/indicator-tables'
import { readPostgresCurrentCandidateIds, readPostgresEffectiveQualificationsBatch, type PostgresQualificationTransaction } from '../../../sme-roster/public'
import { panoramaFields, type PanoramaConditions, type PanoramaResult, type PanoramaRow } from '../../lib/panorama'
import { metrics, type Metric } from '../../lib/metrics'

// Drizzle has no COALESCE/NULLIF builder for the shared directory display order.
const district = sql<string | null>`coalesce(${enterpriseRegion.name}, nullif(${enterprise.district}, ''), ${enterpriseDirectory.districtCode})`

export async function readPanoramaInSnapshot(tx: PostgresQualificationTransaction, query: PanoramaConditions,
  asOf: number, window?: { page: number; limit: number },
  fields: readonly (typeof panoramaFields[number])[] = panoramaFields): Promise<PanoramaResult> {
  const scope = and(eq(ad.isCurrent, true), eq(ad.year, query.year), eq(ad.basis, query.basis))
  const owner = eq(ad.enterpriseId, enterprise.id)
  const adopted = (metric: Metric, expression: SQL | typeof val.amount) => tx.select({ value: expression }).from(ad)
    .innerJoin(val, eq(val.id, ad.valueId)).where(and(scope, owner, eq(ad.metric, metric)))

  // Drizzle has no CASE/arithmetic or NULLS LAST builder. PostgreSQL numeric keeps the source precision, even past the safe integer range.
  const scale = sql`case ${val.unit} when '元' then 1 when '万元' then 10000 when '亿元' then 100000000
    end`
  const min = query.revenueMin
  const threshold = min === undefined ? undefined : tx.select({ enterpriseId: ad.enterpriseId, outcome: sql<string>`case
    when coalesce(${val.amount}, ${val.lower}) * ${scale} >= ${min}::numeric * 10000 then 'match'
    when coalesce(${val.amount}, ${val.upper}) * ${scale} < ${min}::numeric * 10000 then 'below'
    when ${scale} is not null and (${val.lower} is not null or ${val.upper} is not null) then 'uncertain' end`.as('outcome') })
    .from(ad).innerJoin(val, eq(val.id, ad.valueId)).where(and(scope, eq(ad.metric, 'revenue'))).as('revenue_threshold')
  const sorts = query.sorts.map(({ field, direction }) => {
    const value = field === 'name' ? enterprise.nameNorm : field === 'uscc' ? enterprise.usccNorm : field === 'district' ? district
      : field === 'rdStaff' || field === 'rdRatio' ? adopted(field, val.amount)
      : adopted(field, sql`coalesce(${val.amount}, ${val.lower}, ${val.upper}) * ${scale}`)
    return sql`${direction === 'asc' ? asc(value) : desc(value)} nulls last`
  })
  const titleCandidates = query.title ? await readPostgresCurrentCandidateIds(tx, query.title) : undefined
  if (titleCandidates?.length === 0) return { total: 0, uncertain: 0, asOf, rows: [] }
  const selection = tx.select({ id: enterprise.id, ...(threshold ? { outcome: threshold.outcome } : {}) })
    .from(enterprise).leftJoin(enterpriseDirectory, eq(enterpriseDirectory.enterpriseId, enterprise.id))
    .leftJoin(enterpriseRegion, eq(enterpriseRegion.code, enterpriseDirectory.districtCode))
    .leftJoin(enterpriseMerge, eq(enterpriseMerge.fromEnterpriseId, enterprise.id))
    .$dynamic()
  if (threshold) selection.innerJoin(threshold, eq(threshold.enterpriseId, enterprise.id))
  const possible = await selection.where(and(
    // One array bind also supports rosters beyond the PostgreSQL parameter limit.
    titleCandidates ? sql`${enterprise.id} = ANY(${sql.param(titleCandidates)}::bigint[])` : undefined,
    threshold ? inArray(threshold.outcome, ['match', 'uncertain']) : undefined,
    isNull(enterpriseMerge.fromEnterpriseId), isNull(enterpriseDirectory.removedReason), query.district ? eq(district, query.district) : undefined))
    .orderBy(...sorts, enterprise.id)
  const qualifications = query.title ? await readPostgresEffectiveQualificationsBatch(tx, possible.map(row => row.id), asOf) : undefined
  const eligible = qualifications ? possible.filter(row => qualifications.get(row.id)?.some(item => item.titleCode === query.title)) : possible
  const matches = !threshold ? eligible : eligible.filter(row => row.outcome === 'match')
  const uncertain = eligible.length - matches.length
  const ids = (window ? matches.slice((window.page - 1) * window.limit, window.page * window.limit) : matches).map(row => row.id)
  const result: PanoramaResult = { total: matches.length, uncertain, asOf, rows: [] }
  const displayedMetrics = metrics.filter(metric => fields.includes(metric))
  // The lowest tier's candidate reader includes sources for every tier. Only assess
  // candidate enterprises, but keep every matched enterprise in the export.
  const candidates = !window && !qualifications && fields.includes('titles') && ids.length
    ? new Set(await readPostgresCurrentCandidateIds(tx, 'innovative_sme')) : undefined
  const displayedTitles = candidates
    ? await readPostgresEffectiveQualificationsBatch(tx, ids.filter(id => candidates.has(id)), asOf) : qualifications
  // Keep export hydration bounded as well. All batches use this caller's snapshot.
  for (let start = 0; start < ids.length; start += 500) {
    const block = ids.slice(start, start + 500)
    const effective = displayedTitles ?? (fields.includes('titles') ? await readPostgresEffectiveQualificationsBatch(tx, block, asOf) : undefined)
    const profiles = await tx.select({ id: enterprise.id, name: enterprise.name, uscc: enterprise.usccNorm, district })
      .from(enterprise).leftJoin(enterpriseDirectory, eq(enterpriseDirectory.enterpriseId, enterprise.id))
      .leftJoin(enterpriseRegion, eq(enterpriseRegion.code, enterpriseDirectory.districtCode)).where(inArray(enterprise.id, block))
    const rows = new Map<number, PanoramaRow>(profiles.map(p => [p.id, { ...p, titles: effective?.get(p.id)?.map(t => t.titleCode) ?? [], indicators: {} }]))
    if (displayedMetrics.length) {
      const values = await tx.select({ enterpriseId: ad.enterpriseId, metric: ad.metric, valueId: ad.valueId,
        amount: val.amount, lower: val.lower, upper: val.upper, unit: val.unit, unavailableReason: val.unavailableReason })
        .from(ad).innerJoin(val, eq(val.id, ad.valueId)).where(and(scope, inArray(ad.enterpriseId, block),
          displayedMetrics.length < metrics.length ? inArray(ad.metric, displayedMetrics) : undefined))
      for (const { enterpriseId, metric, ...value } of values) rows.get(enterpriseId)!.indicators[metric] = value
    }
    result.rows.push(...block.map(id => rows.get(id)!))
  }
  return result
}
