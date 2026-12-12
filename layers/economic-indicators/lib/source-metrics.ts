import { metricLabels } from './metrics'

export const sourceMetricLabels = {
  ...metricLabels,
  revenueGrowth: '营业收入增长率',
  debtToAssetRatio: '资产负债率',
  rdStaffShare: '研发人员占比',
  mainRevenueShare: '主营业务收入占比',
  mainRevenueGrowth: '主营业务收入增长率',
  revenueTwoYearCagr: '营收两年复合增长率',
  rdExpenseTwoYearTotal: '两年研发费用合计',
}

export type SourceMetric = keyof typeof sourceMetricLabels
export interface SourceObservation {
  sourceRowId: number
  sourceUscc: string | null
  attribution: 'current' | 'historical' | 'pending'
  metric: SourceMetric
  basis: string
  locator: string
  material: string
  originalValue: string | null
  amount: string | null
  unit: string
  interval: boolean
}
