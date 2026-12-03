export interface IndicatorScope {
  enterpriseId: number
  year: number
  basis: string
  metric: 'revenue'
}

export interface IndicatorValue extends IndicatorScope {
  id: number
  originalValue: string | null
  amount: string | null
  lower: string | null
  upper: string | null
  unit: string
  material: string
  locator: string
}

export interface IndicatorAdoption {
  id: number
  valueId: number
  predecessorId: number | null
  actor: string
  reason: string
  adoptedAt: string
}

export interface IndicatorProvenance {
  values: IndicatorValue[]
  history: IndicatorAdoption[]
}

export interface AdoptedRevenue extends IndicatorScope {
  name: string
  valueId: number
  amount: string | null
  lower: string | null
  upper: string | null
  unit: string
}

export function displayRevenue(value: Pick<IndicatorValue, 'amount' | 'lower' | 'upper' | 'unit'>) {
  if (value.amount !== null) return value.amount + ' ' + value.unit
  if (value.lower !== null && value.upper !== null) return value.lower + ' 至 ' + value.upper + ' ' + value.unit
  if (value.lower !== null) return '≥ ' + value.lower + ' ' + value.unit
  if (value.upper !== null) return '≤ ' + value.upper + ' ' + value.unit
  return '未提供'
}
