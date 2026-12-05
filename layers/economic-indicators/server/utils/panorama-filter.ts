import { and, desc, eq, exists, gt, lt, gte, ilike, inArray, isNotNull, isNull, lte, ne, notExists, or, sql, type SQL } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { enterprise } from '../../../../db/postgresql/enterprise-tables'
import { indicatorAdoption as ad, indicatorValue as val } from '../../../../db/postgresql/indicator-tables'
import { unitsFor } from '../../lib/metrics'
import { annualSortEntries } from '../../lib/panorama'
import { parseExpression, type Expression } from '../../lib/panorama-expression'
import type { PanoramaFilter } from '../../lib/panorama-filter'

type Reader = Pick<NodePgDatabase, 'select'>

function expressionValue(tx: Reader, node: Expression, district: SQL, basis: string): SQL {
  switch (node.kind) {
    case 'literal': return sql`${node.value}::numeric`
    case 'text': return sql`${node.value}::text`
    case 'identity': return node.field === 'district' ? district : (node.field === 'name' ? enterprise.name : enterprise.usccNorm).getSQL()
    case 'metric': {
      const amount = sql`${val.amount} * (case ${val.unit} when '元' then 0.0001 when '亿元' then 10000 else 1 end)`
      const value = tx.select({ amount }).from(ad).innerJoin(val, eq(ad.valueId, val.id))
        .where(and(eq(ad.enterpriseId, enterprise.id), eq(ad.metric, node.metric), eq(ad.year, node.year), eq(ad.isCurrent, true), inArray(val.unit, unitsFor(node.metric))))
        .orderBy(desc(eq(ad.basis, basis)), isNull(val.amount), ad.basis, ad.valueId).limit(1)
      return sql`(${value})`
    }
    case 'binary': {
      const left = expressionValue(tx, node.left, district, basis)
      const right = expressionValue(tx, node.right, district, basis)
      switch (node.operator) {
        case '+': return sql`(${left} + ${right})`
        case '-': return sql`(${left} - ${right})`
        case '*': return sql`(${left} * ${right})`
        case '/': return sql`(${left} / nullif(${right}, 0))`
        case '=': return eq(left, right)
        case '!=': return ne(left, right)
        case '>': return gt(left, right)
        case '<': return lt(left, right)
        case '>=': return gte(left, right)
        case '<=': return lte(left, right)
        case '且': return and(left, right)!
        case '或': return or(left, right)!
        default: throw new Error('未知运算符。')
      }
    }
  }
}

// Numeric bounds are compared in the field's display unit. Both bounds of a range
// must satisfy the condition on the same adopted value.
export function panoramaPredicate(tx: Pick<NodePgDatabase, 'select'>, filter: PanoramaFilter | undefined, year: number, district: SQL, basis: string): SQL | undefined {
  if (!filter?.rules.length) return
  const predicates = filter.rules.map(rule => {
    if ('rules' in rule) return panoramaPredicate(tx, rule, year, district, basis)
    if (rule.field === 'expression') return expressionValue(tx, parseExpression(rule.value), district, basis)
    const annual = annualSortEntries.find(entry => entry.key === rule.field)
    if (!annual) {
      const field = rule.field === 'district' ? district : rule.field === 'uscc' ? enterprise.usccNorm : enterprise.name
      if (rule.op === 'empty') return or(isNull(field), eq(field.getSQL(), ''))
      if (rule.op === 'present') return ne(field.getSQL(), '')
      const literal = rule.value.trim().replace(/[\\%_]/g, '\\$&')
      return ilike(field, rule.op === 'eq' ? literal : '%' + literal + '%')
    }
    const scale = sql`case ${val.unit} when '元' then 0.0001 when '万元' then 1 when '亿元' then 10000 else 1 end`
    const low = sql`coalesce(${val.amount}, ${val.lower}) * ${scale}`
    const high = sql`coalesce(${val.amount}, ${val.upper}) * ${scale}`
    let comparison: SQL | undefined
    if (rule.op === 'eq') comparison = and(eq(low, rule.value), eq(high, rule.value))
    if (rule.op === 'gt') comparison = gt(low, rule.value)
    if (rule.op === 'lt') comparison = lt(high, rule.value)
    if (rule.op === 'gte' || rule.op === 'between') comparison = gte(low, rule.value)
    if (rule.op === 'lte' || rule.op === 'between') comparison = and(comparison, lte(high, rule.op === 'between' ? rule.end! : rule.value))
    const matches = tx.select({ id: ad.id }).from(ad).innerJoin(val, eq(val.id, ad.valueId))
      .where(and(eq(ad.enterpriseId, enterprise.id), eq(ad.metric, annual.metric), eq(ad.year, year + annual.offset),
        eq(ad.isCurrent, true), inArray(val.unit, unitsFor(annual.metric)), or(isNotNull(val.amount), isNotNull(val.lower), isNotNull(val.upper)), comparison))
    return rule.op === 'empty' ? notExists(matches) : exists(matches)
  })
  return filter.mode === 'all' ? and(...predicates) : or(...predicates)
}
