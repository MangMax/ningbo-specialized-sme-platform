import { metricLabels, type Metric } from './metrics'

export const indicatorColumns = ['name', 'metric', 'year', 'basis', 'amount'] as const
export type IndicatorColumn = typeof indicatorColumns[number]
export const columnLabels: Record<IndicatorColumn, string> = { name: '企业', metric: '指标', year: '年度', basis: '口径', amount: '采用值' }
export const valueKinds = { exact: '精确值', interval: '区间', missing: '未提供', unavailable: '无法计算' }
export interface IndicatorFilters {
  name?: string
  metric?: Metric
  year?: number
  basis?: string
  kind?: keyof typeof valueKinds
  min?: string
  max?: string
}
export const comparisonUnit = (metric?: Metric) => metric === 'rdStaff' ? '人' : metric === 'rdRatio' ? '%' : '万元'
export function filterChips(f: IndicatorFilters) {
  const unit = comparisonUnit(f.metric)
  const labels = { name: f.name && '企业：' + f.name, metric: f.metric && '指标：' + metricLabels[f.metric],
    year: f.year && '年度：' + f.year, basis: f.basis && '口径：' + f.basis, kind: f.kind && '值类型：' + valueKinds[f.kind],
    min: f.min && '采用值 ≥ ' + f.min + ' ' + unit, max: f.max && '采用值 ≤ ' + f.max + ' ' + unit }
  return Object.entries(labels).flatMap(([key, label]) => label ? [{ key, label: String(label) }] : [])
}
