import { metrics, metricLabels, type Metric } from './metrics'
import type { AdoptedRevenue } from './contracts'
import { TITLE_SEED, type TitleCode } from '../../../db/titles'

export const sortFields = ['name', 'uscc', 'district', ...metrics] as const
export const panoramaFields = ['name', 'district', 'titles', 'revenue', 'rdExpense', 'uscc', 'mainRevenue', 'rdStaff', 'assets', 'rdRatio'] as const
export const labels = { name: '企业名称', uscc: '统一社会信用代码', district: '区县', titles: '当前有效资格', ...metricLabels }
export const titleLabels = Object.fromEntries(TITLE_SEED.map(t => [t.code, t.nameZh])) as Record<TitleCode, string>
export type PanoramaSort = { field: typeof sortFields[number]; direction: 'asc' | 'desc' }
export interface PanoramaConditions {
  year: number
  basis: string
  district?: string
  title?: TitleCode
  revenueMin?: string
  sorts: PanoramaSort[]
}
export type PanoramaCell = Pick<AdoptedRevenue, 'valueId' | 'amount' | 'lower' | 'upper' | 'unit' | 'unavailableReason'>
export interface PanoramaRow {
  id: number
  name: string
  district: string | null
  uscc: string | null
  titles: TitleCode[]
  indicators: Partial<Record<Metric, PanoramaCell>>
}
export interface PanoramaResult {
  total: number
  uncertain: number
  asOf: number
  rows: PanoramaRow[]
}
