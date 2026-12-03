import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm'
import { enterprise, enterpriseDirectory, enterpriseMerge, enterpriseRegion } from '../../../../db/postgresql/enterprise-tables'
import { indicatorAdoption as ad, indicatorValue as val } from '../../../../db/postgresql/indicator-tables'
import { readPostgresEffectiveQualificationsBatch, type PostgresQualificationTransaction } from '../../../sme-roster/public'
import type { PanoramaConditions, PanoramaResult, PanoramaRow } from '../../lib/panorama'
import type { Metric } from '../../lib/metrics'

// Drizzle has no COALESCE/NULLIF builder for the shared directory display order.
const district = sql<string | null>`coalesce(${enterpriseRegion.name}, nullif(${enterprise.district}, ''), ${enterpriseDirectory.districtCode})`

export async function readPanoramaInSnapshot(tx: PostgresQualificationTransaction, query: PanoramaConditions,
  asOf: number, window?: { page: number; limit: number }): Promise<PanoramaResult> {
  const scope = and(eq(ad.isCurrent, true), eq(ad.year, query.year), eq(ad.basis, query.basis))
  const owner = eq(ad.enterpriseId, enterprise.id)
  const adopted = (metric: Metric, expression: SQL | typeof val.amount) => tx.select({ value: expression }).from(ad)
    .innerJoin(val, eq(val.id, ad.valueId)).where(and(scope, owner, eq(ad.metric, metric)))

  // Drizzle has no CASE/arithmetic or NULLS LAST builder. PostgreSQL numeric keeps the source precision, even past the safe integer range.
  const scale = sql`case ${val.unit} when '元' then 1 when '万元' then 10000 when '亿元' then 100000000
    end`
  const min = query.revenueMin
  const threshold = min === undefined ? undefined : adopted('revenue', sql`case
    when coalesce(${val.amount}, ${val.lower}) * ${scale} >= ${min}::numeric * 10000 then 'match'
    when coalesce(${val.amount}, ${val.upper}) * ${scale} < ${min}::numeric * 10000 then 'below'
    when ${scale} is not null and (${val.lower} is not null or ${val.upper} is not null) then 'uncertain' end`)
  const sorts = query.sorts.map(({ field, direction }) => {
    const value = field === 'name' ? enterprise.nameNorm : field === 'uscc' ? enterprise.usccNorm : field === 'district' ? district
      : field === 'rdStaff' || field === 'rdRatio' ? adopted(field, val.amount)
      : adopted(field, sql`coalesce(${val.amount}, ${val.lower}, ${val.upper}) * ${scale}`)
    return sql`${direction === 'asc' ? asc(value) : desc(value)} nulls last`
  })
  const candidates = await tx.select({ id: enterprise.id, ...(threshold ? { outcome: sql<string | null>`${threshold}` } : {}) })
    .from(enterprise).leftJoin(enterpriseDirectory, eq(enterpriseDirectory.enterpriseId, enterprise.id))
    .leftJoin(enterpriseRegion, eq(enterpriseRegion.code, enterpriseDirectory.districtCode))
    .leftJoin(enterpriseMerge, eq(enterpriseMerge.fromEnterpriseId, enterprise.id))
    .where(and(isNull(enterpriseMerge.fromEnterpriseId), isNull(enterpriseDirectory.removedReason), query.district ? eq(district, query.district) : undefined))
    .orderBy(...sorts, enterprise.id)
  const possible = !threshold ? candidates : candidates.filter(row => row.outcome === 'match' || row.outcome === 'uncertain')
  const qualifications = query.title ? await readPostgresEffectiveQualificationsBatch(tx, possible.map(row => row.id), asOf) : undefined
  const eligible = qualifications ? possible.filter(row => qualifications.get(row.id)?.some(item => item.titleCode === query.title)) : possible
  const matches = !threshold ? eligible : eligible.filter(row => row.outcome === 'match')
  const uncertain = eligible.length - matches.length
  const ids = (window ? matches.slice((window.page - 1) * window.limit, window.page * window.limit) : matches).map(row => row.id)
  const result: PanoramaResult = { total: matches.length, uncertain, asOf, rows: [] }
  // Keep export hydration bounded as well. All batches use this caller's snapshot.
  for (let start = 0; start < ids.length; start += 500) {
    const block = ids.slice(start, start + 500)
    const effective = qualifications ?? await readPostgresEffectiveQualificationsBatch(tx, block, asOf)
    const profiles = await tx.select({ id: enterprise.id, name: enterprise.name, uscc: enterprise.usccNorm, district })
      .from(enterprise).leftJoin(enterpriseDirectory, eq(enterpriseDirectory.enterpriseId, enterprise.id))
      .leftJoin(enterpriseRegion, eq(enterpriseRegion.code, enterpriseDirectory.districtCode)).where(inArray(enterprise.id, block))
    const rows = new Map<number, PanoramaRow>(profiles.map(p => [p.id, { ...p, titles: effective.get(p.id)?.map(t => t.titleCode) ?? [], indicators: {} }]))
    const values = await tx.select({ enterpriseId: ad.enterpriseId, metric: ad.metric, valueId: ad.valueId,
      amount: val.amount, lower: val.lower, upper: val.upper, unit: val.unit, unavailableReason: val.unavailableReason })
      .from(ad).innerJoin(val, eq(val.id, ad.valueId)).where(and(scope, inArray(ad.enterpriseId, block)))
    for (const { enterpriseId, metric, ...value } of values) rows.get(enterpriseId)!.indicators[metric] = value
    result.rows.push(...block.map(id => rows.get(id)!))
  }
  return result
}
