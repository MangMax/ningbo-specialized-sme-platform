import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { legacyEnterpriseOwners, legacyEnterpriseUscc } from '../../../core/server/public'
import { enterprise } from '../../../../db/postgresql/enterprise-tables'
import { indicatorValue as value } from '../../../../db/postgresql/indicator-tables'
import type { SourceMetric, SourceObservation } from '../../lib/source-metrics'

// The source contract is the 2026 statistical window. It does not roll with the server clock.
const years = { last2year: 2023, lastyear: 2024, thisyear: 2025, nextyear: 2026, next2year: 2027 }
const past = ['last2year', 'lastyear', 'thisyear'] as const
const recent = ['lastyear', 'thisyear'] as const
const future = ['nextyear', 'next2year'] as const
function series(metric: SourceMetric, column: string, unit: string, periods: readonly (keyof typeof years)[], interval = false) {
  return periods.map(period => ({
    metric, locator: column.replace('*', period), unit, year: years[period], interval,
    // The frozen catalog and the legacy form disagree on actual vs forecast for 2025 revenue.
    basis: years[period] >= 2026 || (column === 'revenue_scale_*' && period === 'thisyear') ? '口径待核' : '年度实绩',
  }))
}

export const observationFields = [
  ...series('revenue', 'revenue_scale_*', '万元', [...past, ...future]),
  ...series('revenue', 'business_income_*', '万元', recent, true),
  ...series('mainRevenue', 'mainbusinessincome_*', '万元', [...recent, ...future]),
  ...series('mainRevenue', 'main_income_*', '万元', recent),
  ...series('rdExpense', 'rd_cost_*', '万元', [...recent, ...future]),
  ...series('rdExpense', 'RD_expenses_*', '万元', recent, true),
  ...series('rdRatio', 'R&D_percentage_*', '%', recent),
  ...series('rdRatio', 'RD_percentage_*_interval', '%', recent, true),
  ...series('rdStaff', 'rd_staff_count_*', '人', past),
  ...series('assets', 'asset_total_*', '万元', past),
  ...series('revenueGrowth', 'revenue_growth_*', '%', recent),
  ...series('revenueGrowth', 'business_income_growth_*', '%', recent, true),
  ...series('rdStaffShare', 'rd_staff_ratio_*', '%', past),
  ...series('mainRevenueShare', 'main_revenue_ratio_*', '%', [...past, ...future]),
  ...series('mainRevenueGrowth', 'main_revenue_growth_*', '%', past),
  ...series('debtToAssetRatio', 'asset_liability_ratio_*', '%', future),
  ...series('debtToAssetRatio', 'asset_liability_ratio_*_interval', '%', ['thisyear'], true),
  { metric: 'revenueTwoYearCagr', locator: 'compound_revenue_growth_2year', unit: '%', year: 2025, basis: '两年口径待核', interval: false },
  { metric: 'revenueTwoYearCagr', locator: 'two_year_average_revenue_growth_interval', unit: '%', year: 2025, basis: '两年口径待核', interval: true },
  { metric: 'rdExpenseTwoYearTotal', locator: 'rd_expense_2year', unit: '万元', year: 2025, basis: '2024–2025 年实绩', interval: false },
] as const

export const indicatorSourceColumns = observationFields.map(field => field.locator)
export type IndicatorSourceRow = { id: number; credit_code: string | null } & Record<string, string | number | null>

// A row number may be replaced for the same credit code, but must never be
// reassigned silently to another business. Check ownership before batching.
export async function indicatorOwners(tx: NodePgDatabase) {
  const sources = await tx.selectDistinct({ id: value.sourceRowId, code: value.sourceUscc })
    .from(value).where(isNotNull(value.sourceRowId))
  return new Map(sources.map(source => [source.id!, source.code!]))
}

export function latestObservations(tx: NodePgDatabase, ids: number[]) {
  return tx.selectDistinctOn([value.enterpriseId, value.sourceUscc, value.locator], {
    enterpriseId: value.enterpriseId, sourceUscc: value.sourceUscc, sourceRowId: value.sourceRowId, locator: value.locator, originalValue: value.originalValue,
  }).from(value).where(and(inArray(value.enterpriseId, ids), isNotNull(value.sourceRowId)))
    .orderBy(value.enterpriseId, value.sourceUscc, value.locator, desc(value.id))
}

export async function appendObservations(tx: NodePgDatabase, batch: [number, IndicatorSourceRow[]][]) {
  const previous = await latestObservations(tx, batch.map(([id]) => id))
  const known = new Map(previous.map(row => [row.enterpriseId + ':' + row.sourceUscc + ':' + row.locator, row]))
  const changes: (typeof value.$inferInsert)[] = []
  for (const [enterpriseId, rows] of batch) {
    for (const row of rows) {
      const { code, verdict } = legacyEnterpriseUscc(row.credit_code)
      if (verdict !== 'ok' || !Number.isSafeInteger(row.id)) throw new Error('旧源指标行缺少身份信息')
      for (const { locator, metric, unit, year, basis, interval } of observationFields) {
        const raw = row[locator]
        if (raw === undefined) throw new Error('旧源指标行缺少必要字段')
        const originalValue = raw === null || String(raw).trim() === '' ? null : String(raw)
        const prior = known.get(enterpriseId + ':' + code + ':' + locator)
        if (!prior ? originalValue === null : prior.originalValue === originalValue && prior.sourceRowId === row.id) continue
        const amount = !interval && originalValue !== null && /^-?\d+(\.\d+)?$/.test(originalValue) ? originalValue : null
        changes.push({ enterpriseId, sourceRowId: row.id, sourceUscc: code, material: 'enterprise_zjtx_summary',
          locator, metric, unit, year, basis, originalValue, amount })
      }
    }
  }
  for (let start = 0; start < changes.length; start += 1000) {
    await tx.insert(value).values(changes.slice(start, start + 1000))
  }
  return changes.length
}

export function observationAttribution(owners: Map<string, Set<number>>, enterpriseId: number, currentCode: string,
  sourceUscc: string | null): SourceObservation['attribution'] {
  const candidates = sourceUscc && owners.get(sourceUscc)
  if (!candidates || candidates.size !== 1 || !candidates.has(enterpriseId)) return 'pending'
  return sourceUscc === currentCode ? 'current' : 'historical'
}

export async function annualObservations(tx: NodePgDatabase, enterpriseId: number, year: number): Promise<SourceObservation[]> {
  const rows = await tx.selectDistinctOn([value.sourceUscc, value.locator]).from(value)
    .where(and(eq(value.enterpriseId, enterpriseId), eq(value.year, year), isNotNull(value.sourceRowId)))
    .orderBy(value.sourceUscc, value.locator, desc(value.id))
  if (!rows.length) return []
  const [owner] = await tx.select({ code: enterprise.usccNorm }).from(enterprise).where(eq(enterprise.id, enterpriseId))
  const currentCode = legacyEnterpriseUscc(owner?.code ?? null).code
  const owners = await legacyEnterpriseOwners(tx)
  return rows.map(({ sourceRowId, sourceUscc, locator, metric, material, unit, basis, originalValue, amount }) => {
    const field = observationFields.find(item => item.locator === locator)
    return {
      sourceRowId: sourceRowId!, sourceUscc, attribution: observationAttribution(owners, enterpriseId, currentCode, sourceUscc),
      locator, metric, material, unit, basis: field?.basis ?? basis, originalValue, amount,
      interval: field?.interval === true || (metric === 'rdExpenseTwoYearTotal' && amount === null && originalValue !== null),
    }
  })
}
