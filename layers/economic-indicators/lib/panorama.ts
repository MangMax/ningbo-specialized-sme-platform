import { metrics, metricLabels, type Metric } from './metrics'
import type { AdoptedRevenue } from './contracts'

const yearOffsets = [-3, -2, -1, 0, 1] as const
const identityFields = ['name', 'uscc', 'district'] as const
export function annualSortKey(metric: Metric, offset: number) {
  return `${metric}@${offset}` as const
}
export const annualSortEntries = metrics.flatMap(metric => yearOffsets.map(offset => ({
  key: annualSortKey(metric, offset), metric, offset,
})))
export const selectableSortFields = [...identityFields, ...annualSortEntries.map(entry => entry.key)]
export const sortFields = [...selectableSortFields, ...metrics]
export function sortLabels(year: number): Record<string, string> {
  return { ...labels, ...Object.fromEntries(annualSortEntries.map(({ key, metric, offset }) =>
    [key, metricLabels[metric] + ' ' + (year + offset) + ' 年'])) }
}
export const panoramaFields = ['name', 'district', 'revenue', 'rdExpense', 'uscc', 'mainRevenue', 'rdStaff', 'assets', 'rdRatio'] as const
export const labels = { name: '企业名称', uscc: '统一社会信用代码', district: '区县', ...metricLabels }
export type PanoramaSort = { field: typeof sortFields[number]; direction: 'asc' | 'desc' }
export interface PanoramaConditions {
  year: number
  basis: string
  district?: string
  revenueMin?: string
  filter?: import('./panorama-filter').PanoramaFilter
  sorts: PanoramaSort[]
}
export type PanoramaCell = Pick<AdoptedRevenue, 'valueId' | 'amount' | 'lower' | 'upper' | 'unit' | 'unavailableReason'>
export function panoramaYears(year: number) {
  return yearOffsets.map(offset => year + offset)
}
export type AnnualCell = PanoramaCell & { basis: string }
export interface PanoramaRow {
  id: number
  name: string
  district: string | null
  uscc: string | null
  annual: Partial<Record<Metric, Record<number, AnnualCell[]>>>
  indicators: Partial<Record<Metric, PanoramaCell>>
}
export interface PanoramaResult {
  total: number
  uncertain: number
  rows: PanoramaRow[]
}
