import type { Metric } from './metrics'
import type { IndicatorScope, IndicatorValue } from './contracts'

export interface WorkbookColumn {
  column: string
  header: string
  metric: Metric | null
  year: number | null
  unit: string
}
export interface WorkbookMapping {
  sheet?: string
  nameColumn?: string
  usccColumn?: string
  headerRow?: number
  columns?: Record<string, { metric?: Metric | 'skip'; year?: number; unit?: string }>
  identities?: Record<string, number>
}
export interface WorkbookCell {
  row: number
  column: string
  name: string
  uscc: string
  locator: string
  originalValue: string
}
export interface WorkbookItem extends WorkbookCell {
  enterpriseName: string | null
  enterpriseId: number | null
  candidates: { id: number; name: string; uscc: string | null }[]
  metric: Metric | null
  year: number | null
  unit: string
  issue: string
  conflict: boolean
  current: IndicatorValue | null
}
export interface WorkbookPreview {
  headings: { column: string; header: string }[]
  identityIssue: string
  sheets: string[]
  sheet: string
  columns: WorkbookColumn[]
  items: WorkbookItem[]
  material: string
  sha256: string
  signature: string
  ready: boolean
}
export interface WorkbookReceipt {
  receiptId: number
  items: (IndicatorScope & { valueId: number; locator: string; name: string })[]
}
