import { and, count, eq, gte, isNotNull, isNull, like, lte, or, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { normalizeEnterpriseName } from '#core/lib/enterprise-name'
import { tableOrderBy } from '#core/server/utils/table-sort'
import { usePostgresDirectoryDb } from '../../../../db/postgresql/client'
import { enterprise } from '../../../../db/postgresql/enterprise-tables'
import { indicatorAdoption as ad, indicatorValue as val } from '../../../../db/postgresql/indicator-tables'
import type { paging } from './indicator-input'

// Compare decimals in 万元, 人 or %, while returning the original display unit.
const scale = sql`case when ${ad.metric} = 'rdStaff' then case when ${val.unit} = '人' then 1 end
  when ${ad.metric} = 'rdRatio' then case when ${val.unit} = '%' then 1 end
  else case ${val.unit} when '元' then 0.0001 when '万元' then 1 when '亿元' then 10000 end end`
const low = sql`coalesce(${val.amount}, ${val.lower}) * ${scale}`
const high = sql`coalesce(${val.amount}, ${val.upper}) * ${scale}`
const orderValue = sql`coalesce(${val.amount}, ${val.lower}, ${val.upper}) * ${scale}`
const kinds = {
  exact: isNotNull(val.amount), interval: or(isNotNull(val.lower), isNotNull(val.upper)),
  missing: and(isNull(val.amount), isNull(val.lower), isNull(val.upper), isNull(val.unavailableReason)),
  unavailable: isNotNull(val.unavailableReason),
}

export function adoptedValues(query: z.infer<typeof paging>) {
  const filter = and(eq(ad.isCurrent, true),
    query.enterpriseId === undefined ? undefined : eq(ad.enterpriseId, query.enterpriseId), query.metric && eq(ad.metric, query.metric),
    query.year === undefined ? undefined : eq(ad.year, query.year), query.basis === undefined ? undefined : eq(ad.basis, query.basis),
    query.name ? like(enterprise.nameNorm, '%' + normalizeEnterpriseName(query.name).replace(/[\\%_]/g, '\\$&') + '%') : undefined,
    query.kind && kinds[query.kind], query.min !== undefined ? gte(low, query.min) : undefined,
    query.max !== undefined ? lte(high, query.max) : undefined)
  const order = tableOrderBy(query.sort, { name: enterprise.nameNorm, metric: ad.metric, year: ad.year, basis: ad.basis, amount: orderValue })
  return usePostgresDirectoryDb().transaction(async tx => {
    const from = () => tx.select({ valueId: ad.valueId, enterpriseId: ad.enterpriseId, name: enterprise.name, metric: ad.metric, year: ad.year,
      basis: ad.basis, unavailableReason: val.unavailableReason, amount: val.amount, lower: val.lower, upper: val.upper, unit: val.unit })
      .from(ad).innerJoin(val, eq(val.id, ad.valueId)).innerJoin(enterprise, eq(enterprise.id, ad.enterpriseId)).where(filter)
    const [summary] = await tx.select({ total: count() }).from(from().as('adopted'))
    const rows = await from().orderBy(...order, ad.enterpriseId, ad.metric, ad.year, ad.basis)
      .limit(query.limit).offset((query.page - 1) * query.limit)
    return { rows, total: summary!.total }
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}
