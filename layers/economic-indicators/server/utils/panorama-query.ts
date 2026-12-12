import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { enterprise, enterpriseDirectory, enterpriseMerge, enterpriseRegion } from '../../../../db/postgresql/enterprise-tables'
import { indicatorAdoption as ad, indicatorValue as val } from '../../../../db/postgresql/indicator-tables'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { annualSortEntries, panoramaFields, panoramaYears, type PanoramaConditions, type PanoramaResult, type PanoramaRow } from '../../lib/panorama'
import { panoramaPredicate } from './panorama-filter'
import { metrics, type Metric } from '../../lib/metrics'

// Drizzle has no COALESCE/NULLIF builder for the shared directory display order.
const district = sql<string | null>`coalesce(${enterpriseRegion.name}, nullif(${enterprise.district}, ''), ${enterpriseDirectory.districtCode})`

export async function readPanoramaInSnapshot(tx: Pick<NodePgDatabase, 'select'>, query: PanoramaConditions,
  window?: { page: number; limit: number },
  fields: readonly (typeof panoramaFields[number])[] = panoramaFields,
  consume?: (rows: PanoramaRow[]) => Promise<void>): Promise<PanoramaResult> {
  const scope = and(eq(ad.isCurrent, true), eq(ad.year, query.year), eq(ad.basis, query.basis))
  const owner = eq(ad.enterpriseId, enterprise.id)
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
    let value
    if (field === 'name') value = enterprise.nameNorm
    else if (field === 'uscc') value = enterprise.usccNorm
    else if (field === 'district') value = district
    else {
      const annual = annualSortEntries.find(entry => entry.key === field)
      const metric = annual?.metric ?? field as Metric
      const amount = metric === 'rdStaff' || metric === 'rdRatio' ? val.amount
        : sql`coalesce(${val.amount}, ${val.lower}, ${val.upper}) * ${scale}`
      value = tx.select({ value: amount }).from(ad).innerJoin(val, eq(val.id, ad.valueId))
        .where(and(owner, eq(ad.isCurrent, true), eq(ad.metric, metric), eq(ad.year, query.year + (annual?.offset ?? 0)),
          annual ? undefined : eq(ad.basis, query.basis)))
        .orderBy(desc(eq(ad.basis, query.basis)), isNull(val.amount), ad.basis, ad.valueId).limit(1)
    }
    return sql`${direction === 'asc' ? asc(value) : desc(value)} nulls last`
  })
  const selection = tx.select({ id: enterprise.id, ...(threshold ? { outcome: threshold.outcome } : {}) })
    .from(enterprise).leftJoin(enterpriseDirectory, eq(enterpriseDirectory.enterpriseId, enterprise.id))
    .leftJoin(enterpriseRegion, eq(enterpriseRegion.code, enterpriseDirectory.districtCode))
    .leftJoin(enterpriseMerge, eq(enterpriseMerge.fromEnterpriseId, enterprise.id))
    .$dynamic()
  if (threshold) selection.innerJoin(threshold, eq(threshold.enterpriseId, enterprise.id))
  const possible = await selection.where(and(
    panoramaPredicate(tx, query.filter, query.year, district, query.basis),
    threshold ? inArray(threshold.outcome, ['match', 'uncertain']) : undefined,
    isNull(enterpriseMerge.fromEnterpriseId), isNull(enterpriseDirectory.removedReason), query.district ? eq(district, query.district) : undefined))
    .orderBy(...sorts, enterprise.id)
  const matches = !threshold ? possible : possible.filter(row => row.outcome === 'match')
  const uncertain = possible.length - matches.length
  const ids = (window ? matches.slice((window.page - 1) * window.limit, window.page * window.limit) : matches).map(row => row.id)
  const result: PanoramaResult = { total: matches.length, uncertain, rows: [] }
  const displayedMetrics = metrics.filter(metric => fields.includes(metric))
  // Keep export hydration bounded as well. All batches use this caller's snapshot.
  for (let start = 0; start < ids.length; start += 500) {
    const block = ids.slice(start, start + 500)
    const profiles = await tx.select({ id: enterprise.id, name: enterprise.name, uscc: enterprise.usccNorm, district })
      .from(enterprise).leftJoin(enterpriseDirectory, eq(enterpriseDirectory.enterpriseId, enterprise.id))
      .leftJoin(enterpriseRegion, eq(enterpriseRegion.code, enterpriseDirectory.districtCode)).where(inArray(enterprise.id, block))
    const rows = new Map<number, PanoramaRow>(profiles.map(p => [p.id, { ...p, annual: {}, indicators: {} }]))
    if (displayedMetrics.length) {
      const values = await tx.select({ enterpriseId: ad.enterpriseId, metric: ad.metric, year: ad.year, basis: ad.basis, valueId: ad.valueId,
        amount: val.amount, lower: val.lower, upper: val.upper, unit: val.unit, unavailableReason: val.unavailableReason })
        .from(ad).innerJoin(val, eq(val.id, ad.valueId)).where(and(eq(ad.isCurrent, true), inArray(ad.year, panoramaYears(query.year)), inArray(ad.enterpriseId, block),
          displayedMetrics.length < metrics.length ? inArray(ad.metric, displayedMetrics) : undefined)).orderBy(desc(eq(ad.basis, query.basis)), isNull(val.amount), ad.basis, ad.valueId)
      for (const { enterpriseId, metric, year, basis, ...value } of values) {
        const row = rows.get(enterpriseId)!
        const series = row.annual[metric] ??= {}
        ;(series[year] ??= []).push({ ...value, basis })
        if (year === query.year && basis === query.basis) row.indicators[metric] = value
      }
    }
    const batch = block.map(id => rows.get(id)!)
    if (consume) await consume(batch)
    else result.rows.push(...batch)
  }
  return result
}
