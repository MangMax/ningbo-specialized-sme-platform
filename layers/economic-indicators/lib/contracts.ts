import type { SourceObservation } from './source-metrics'
import type { Metric } from './metrics'
export interface IndicatorScope {
  enterpriseId: number
  year: number
  basis: string
  metric: Metric
}

export interface IndicatorValue extends IndicatorScope {
  id: number
  originalValue: string | null
  amount: string | null
  lower: string | null
  upper: string | null
  unit: string
  material: string
  formula: string | null
  numeratorId: number | null
  denominatorId: number | null
  unavailableReason: string | null
  locator: string
}

export interface IndicatorAdoption {
  id: number
  valueId: number
  isCurrent: boolean
  actor: string
  reason: string
  adoptedAt: string
}

export interface IndicatorProvenance {
  values: IndicatorValue[]
  history: IndicatorAdoption[]
  observations?: SourceObservation[]
  operands?: IndicatorValue[]
}

export interface AdoptedRevenue extends IndicatorScope {
  name: string
  valueId: number
  unavailableReason: string | null
  amount: string | null
  lower: string | null
  upper: string | null
  unit: string
}

export function displayRevenue(value: Pick<IndicatorValue, 'amount' | 'lower' | 'upper' | 'unit'> & { unavailableReason?: string | null }) {
  if (value.amount !== null) return value.amount + ' ' + value.unit
  if (value.lower !== null && value.upper !== null) return value.lower + ' 至 ' + value.upper + ' ' + value.unit
  if (value.lower !== null) return '≥ ' + value.lower + ' ' + value.unit
  if (value.upper !== null) return '≤ ' + value.upper + ' ' + value.unit
  return value.unavailableReason ? '无法计算 · ' + value.unavailableReason : '未提供'
}
