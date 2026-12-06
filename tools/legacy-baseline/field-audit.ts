import type { TableColumnMeta } from './baseline.ts'
import {
  JOINED_EXPORT_EXTRA_FIELDS,
  LEGACY_147_FIELD_CATALOG,
  resolveFieldYear,
  resolveStatisticalWindow,
  type FieldDisposition,
  type FieldDomainBoundary,
  type FieldValueKind,
} from './field-catalog.ts'
import { stableJsonHash } from './privacy-guard.ts'
import type { LegacySqlContract } from './sql-contract.ts'

export interface SchemaDriftItem {
  sourceColumn: string
  kind: 'missing_in_snapshot' | 'extra_in_snapshot' | 'type_mismatch' | 'ordinal_mismatch'
  catalogValue: string | number | null
  snapshotValue: string | number | null
}

export interface ExportMappingDriftItem {
  sourceExpr: string
  headerAlias: string
  commentedOut: boolean
  reason: 'unmapped_sql_column' | 'header_mismatch'
  expectedHeader?: string | null
}

export interface FieldCatalogAuditReport {
  statisticalYear: number
  windowYears: readonly number[]
  catalogColumnCount: number
  uniqueSourceColumnCount: number
  joinedExtraFieldCount: number
  catalogIntegrityOk: boolean
  windowResolvedYears: number[]
  schemaComparisonPerformed: boolean
  schemaDrifts: SchemaDriftItem[]
  exportComparisonPerformed: boolean
  exportDrifts: ExportMappingDriftItem[]
  countsByDisposition: Record<FieldDisposition, number>
  countsByDomainBoundary: Record<FieldDomainBoundary, number>
  countsByValueKind: Record<FieldValueKind, number>
  pendingItemColumnCount: number
  exportedSummaryColumnCount: number
  unexportedSummaryColumnCount: number
  catalogDigest: string
}

export function auditFieldCatalog(options: {
  schemaColumns?: readonly TableColumnMeta[]
  sqlContract?: LegacySqlContract
  statisticalYear?: number
} = {}): FieldCatalogAuditReport {
  const statisticalYear = options.statisticalYear ?? 2026
  const windowYears = resolveStatisticalWindow(statisticalYear)

  const byName = new Map<string, typeof LEGACY_147_FIELD_CATALOG[number]>()
  const resolvedYearSet = new Set<number>()

  const countsByDisposition: Record<FieldDisposition, number> = {
    target_module: 0,
    public_relation: 0,
    derived: 0,
    pending_review: 0,
  }
  const countsByDomainBoundary: Record<FieldDomainBoundary, number> = {
    identity: 0,
    qualification: 0,
    cultivation: 0,
    lead_source: 0,
    economic_indicator: 0,
    innovation_profile: 0,
    mentoring_legacy_shadow: 0,
    contact_pii: 0,
    sync_meta: 0,
  }
  const countsByValueKind: Record<FieldValueKind, number> = {
    exact: 0,
    interval: 0,
    mixed_exact_and_interval: 0,
    text: 0,
    code: 0,
    boolean: 0,
    date: 0,
    pending: 0,
  }

  let pendingItemColumnCount = 0
  let exportedSummaryColumnCount = 0

  for (const field of LEGACY_147_FIELD_CATALOG) {
    byName.set(field.sourceColumn, field)
    countsByDisposition[field.disposition] += 1
    countsByDomainBoundary[field.domainBoundary] += 1
    countsByValueKind[field.valueKind] += 1
    if (field.pendingItems.length > 0) pendingItemColumnCount += 1
    if (field.exportHeader != null) exportedSummaryColumnCount += 1
    const y = resolveFieldYear(field.yearBasis, statisticalYear)
    if (y != null) resolvedYearSet.add(y)
  }

  // Compare against frozen snapshot schema (enterprise_zjtx_summary)
  const schemaDrifts: SchemaDriftItem[] = []
  const ezsCols = (options.schemaColumns ?? []).filter(c => c.tableName === 'enterprise_zjtx_summary')
  const schemaComparisonPerformed = ezsCols.length > 0

  if (schemaComparisonPerformed) {
    const snapByName = new Map(ezsCols.map(c => [c.columnName, c]))
    for (const field of LEGACY_147_FIELD_CATALOG) {
      const snap = snapByName.get(field.sourceColumn)
      if (!snap) {
        schemaDrifts.push({
          sourceColumn: field.sourceColumn,
          kind: 'missing_in_snapshot',
          catalogValue: field.sourceType,
          snapshotValue: null,
        })
        continue
      }
      if (snap.ordinalPosition !== field.ordinal) {
        schemaDrifts.push({
          sourceColumn: field.sourceColumn,
          kind: 'ordinal_mismatch',
          catalogValue: field.ordinal,
          snapshotValue: snap.ordinalPosition,
        })
      }
      if (snap.columnType.toLowerCase() !== field.sourceType.toLowerCase()) {
        schemaDrifts.push({
          sourceColumn: field.sourceColumn,
          kind: 'type_mismatch',
          catalogValue: field.sourceType,
          snapshotValue: snap.columnType,
        })
      }
    }
    for (const snap of ezsCols) {
      if (!byName.has(snap.columnName)) {
        schemaDrifts.push({
          sourceColumn: snap.columnName,
          kind: 'extra_in_snapshot',
          catalogValue: null,
          snapshotValue: snap.columnType,
        })
      }
    }
  }

  // Compare against legacy-export.sql columns
  const exportDrifts: ExportMappingDriftItem[] = []
  const exportComparisonPerformed = Boolean(options.sqlContract)
  if (options.sqlContract) {
    const extraByKey = new Map(
      JOINED_EXPORT_EXTRA_FIELDS.map(f => [`${f.tableAlias}.${f.sourceColumn}`, f]),
    )
    const allSqlCols = [...options.sqlContract.activeColumns, ...options.sqlContract.commentedColumns]
    for (const col of allSqlCols) {
      if (col.tableAlias === 'ezs') {
        const spec = byName.get(col.columnName)
        if (!spec) {
          exportDrifts.push({
            sourceExpr: col.sourceExpr,
            headerAlias: col.headerAlias,
            commentedOut: col.commentedOut,
            reason: 'unmapped_sql_column',
          })
        } else if (spec.exportHeader !== col.headerAlias) {
          exportDrifts.push({
            sourceExpr: col.sourceExpr,
            headerAlias: col.headerAlias,
            commentedOut: col.commentedOut,
            reason: 'header_mismatch',
            expectedHeader: spec.exportHeader,
          })
        }
      } else {
        const extra = extraByKey.get(`${col.tableAlias}.${col.columnName}`)
        if (!extra) {
          exportDrifts.push({
            sourceExpr: col.sourceExpr,
            headerAlias: col.headerAlias,
            commentedOut: col.commentedOut,
            reason: 'unmapped_sql_column',
          })
        } else if (extra.exportHeader !== col.headerAlias) {
          exportDrifts.push({
            sourceExpr: col.sourceExpr,
            headerAlias: col.headerAlias,
            commentedOut: col.commentedOut,
            reason: 'header_mismatch',
            expectedHeader: extra.exportHeader,
          })
        }
      }
    }
  }

  const catalogIntegrityOk = LEGACY_147_FIELD_CATALOG.length === 147
    && byName.size === 147
    && LEGACY_147_FIELD_CATALOG.every((f, idx) => f.ordinal === idx + 1)

  return {
    statisticalYear,
    windowYears,
    catalogColumnCount: LEGACY_147_FIELD_CATALOG.length,
    uniqueSourceColumnCount: byName.size,
    joinedExtraFieldCount: JOINED_EXPORT_EXTRA_FIELDS.length,
    catalogIntegrityOk,
    windowResolvedYears: [...resolvedYearSet].sort((a, b) => a - b),
    schemaComparisonPerformed,
    schemaDrifts,
    exportComparisonPerformed,
    exportDrifts,
    countsByDisposition,
    countsByDomainBoundary,
    countsByValueKind,
    pendingItemColumnCount,
    exportedSummaryColumnCount,
    unexportedSummaryColumnCount: LEGACY_147_FIELD_CATALOG.length - exportedSummaryColumnCount,
    catalogDigest: stableJsonHash({
      fields: LEGACY_147_FIELD_CATALOG,
      extra: JOINED_EXPORT_EXTRA_FIELDS,
    }),
  }
}
