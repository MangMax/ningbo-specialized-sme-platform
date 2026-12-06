import type { TableColumnMeta } from './baseline.ts'
import {
  EXPECTED_LEGACY_EXPORT_ACTIVE_PROJECTION,
  EXPECTED_LEGACY_EXPORT_COMMENTED_PROJECTION,
  JOINED_EXPORT_EXTRA_FIELDS,
  LEGACY_147_FIELD_CATALOG,
  resolveFieldYear,
  resolveStatisticalWindow,
  type ExpectedExportProjectionColumn,
  type FieldDisposition,
  type FieldDomainBoundary,
  type FieldValueKind,
} from './field-catalog.ts'
import { stableJsonHash } from './privacy-guard.ts'
import type { LegacySqlColumn, LegacySqlContract } from './sql-contract.ts'

export interface SchemaDriftItem {
  sourceColumn: string
  kind: 'missing_in_snapshot' | 'extra_in_snapshot' | 'type_mismatch' | 'ordinal_mismatch' | 'nullability_mismatch'
  catalogValue: string | number | null
  snapshotValue: string | number | null
}

export interface ExportMappingDriftItem {
  sourceExpr: string
  headerAlias: string
  commentedOut: boolean
  reason:
    | 'unmapped_sql_column'
    | 'unmapped_sql_expression'
    | 'header_mismatch'
    | 'missing_expected_column'
    | 'order_mismatch'
    | 'commented_state_mismatch'
    | 'duplicate_sql_column'
  expectedHeader?: string | null
  expectedOrdinal?: number | null
  actualOrdinal?: number | null
}

export interface FieldCatalogAuditReport {
  statisticalYear: number
  windowYears: readonly number[]
  catalogColumnCount: number
  uniqueSourceColumnCount: number
  joinedExtraFieldCount: number
  expectedActiveExportColumnCount: number
  expectedCommentedExportColumnCount: number
  actualActiveExportColumnCount: number | null
  actualCommentedExportColumnCount: number | null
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
  const schemaComparisonPerformed = options.schemaColumns !== undefined
  const ezsCols = (options.schemaColumns ?? []).filter(c => c.tableName === 'enterprise_zjtx_summary')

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
      const expectedIsNullable = field.nullability === 'not_null' ? 'NO' : 'YES'
      const actualIsNullable = String(snap.isNullable ?? '').trim().toUpperCase()
      if (actualIsNullable !== expectedIsNullable) {
        schemaDrifts.push({
          sourceColumn: field.sourceColumn,
          kind: 'nullability_mismatch',
          catalogValue: `${field.nullability} (${expectedIsNullable})`,
          snapshotValue: snap.isNullable ?? null,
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

  // Compare against expected ordered legacy-export.sql projection (active & commented separately)
  const exportDrifts: ExportMappingDriftItem[] = []
  const exportComparisonPerformed = Boolean(options.sqlContract)
  if (options.sqlContract) {
    const compareProjection = (
      expected: readonly ExpectedExportProjectionColumn[],
      actual: readonly LegacySqlColumn[],
      otherExpectedMap: Map<string, ExpectedExportProjectionColumn>,
    ) => {
      const expectedByExpr = new Map(expected.map(e => [`${e.tableAlias}.${e.sourceColumn}`, e]))
      const actualByExpr = new Map<string, LegacySqlColumn>()

      for (const col of actual) {
        const expr = col.sourceExpr
        if (actualByExpr.has(expr)) {
          exportDrifts.push({
            sourceExpr: expr,
            headerAlias: col.headerAlias,
            commentedOut: col.commentedOut,
            reason: 'duplicate_sql_column',
            actualOrdinal: col.ordinal,
          })
          continue
        }
        actualByExpr.set(expr, col)

        const exp = expectedByExpr.get(expr)
        if (!exp) {
          const other = otherExpectedMap.get(expr)
          if (other) {
            exportDrifts.push({
              sourceExpr: expr,
              headerAlias: col.headerAlias,
              commentedOut: col.commentedOut,
              reason: 'commented_state_mismatch',
              expectedHeader: other.exportHeader,
              expectedOrdinal: other.ordinal,
              actualOrdinal: col.ordinal,
            })
          } else {
            exportDrifts.push({
              sourceExpr: expr,
              headerAlias: col.headerAlias,
              commentedOut: col.commentedOut,
              reason: col.isExpression ? 'unmapped_sql_expression' : 'unmapped_sql_column',
              actualOrdinal: col.ordinal,
            })
          }
          continue
        }

        if (exp.exportHeader !== col.headerAlias) {
          exportDrifts.push({
            sourceExpr: expr,
            headerAlias: col.headerAlias,
            commentedOut: col.commentedOut,
            reason: 'header_mismatch',
            expectedHeader: exp.exportHeader,
            expectedOrdinal: exp.ordinal,
            actualOrdinal: col.ordinal,
          })
        }
      }

      // Check deleted/missing expected columns
      for (const exp of expected) {
        const expr = `${exp.tableAlias}.${exp.sourceColumn}`
        if (!actualByExpr.has(expr)) {
          exportDrifts.push({
            sourceExpr: expr,
            headerAlias: exp.exportHeader,
            commentedOut: exp.commentedOut,
            reason: 'missing_expected_column',
            expectedHeader: exp.exportHeader,
            expectedOrdinal: exp.ordinal,
            actualOrdinal: null,
          })
        }
      }

      // Check relative order over common expected columns
      const commonExpectedOrder = expected
        .map(e => `${e.tableAlias}.${e.sourceColumn}`)
        .filter(expr => actualByExpr.has(expr))
      const commonActualOrder = actual
        .map(c => c.sourceExpr)
        .filter(expr => expectedByExpr.has(expr))

      const minLen = Math.min(commonExpectedOrder.length, commonActualOrder.length)
      for (let i = 0; i < minLen; i += 1) {
        if (commonActualOrder[i] !== commonExpectedOrder[i]) {
          const expr = commonActualOrder[i]!
          const col = actualByExpr.get(expr)!
          const exp = expectedByExpr.get(expr)!
          exportDrifts.push({
            sourceExpr: expr,
            headerAlias: col.headerAlias,
            commentedOut: col.commentedOut,
            reason: 'order_mismatch',
            expectedHeader: exp.exportHeader,
            expectedOrdinal: exp.ordinal,
            actualOrdinal: col.ordinal,
          })
        }
      }
    }

    const activeExpectedMap = new Map(
      EXPECTED_LEGACY_EXPORT_ACTIVE_PROJECTION.map(e => [`${e.tableAlias}.${e.sourceColumn}`, e]),
    )
    const commentedExpectedMap = new Map(
      EXPECTED_LEGACY_EXPORT_COMMENTED_PROJECTION.map(e => [`${e.tableAlias}.${e.sourceColumn}`, e]),
    )

    compareProjection(EXPECTED_LEGACY_EXPORT_ACTIVE_PROJECTION, options.sqlContract.activeColumns, commentedExpectedMap)
    compareProjection(EXPECTED_LEGACY_EXPORT_COMMENTED_PROJECTION, options.sqlContract.commentedColumns, activeExpectedMap)
  }

  // Verify internal consistency of EXPECTED_LEGACY_EXPORT_ACTIVE_PROJECTION against catalog + extra fields
  const extraByKey = new Map(JOINED_EXPORT_EXTRA_FIELDS.map(f => [`${f.tableAlias}.${f.sourceColumn}`, f]))
  const expectedProjectionAligned = EXPECTED_LEGACY_EXPORT_ACTIVE_PROJECTION.every((p) => {
    if (p.tableAlias === 'ezs') return byName.get(p.sourceColumn)?.exportHeader === p.exportHeader
    const ex = extraByKey.get(`${p.tableAlias}.${p.sourceColumn}`)
    return Boolean(ex && !ex.commentedOutInLegacySql && ex.exportHeader === p.exportHeader)
  }) && EXPECTED_LEGACY_EXPORT_COMMENTED_PROJECTION.every((p) => {
    const ex = extraByKey.get(`${p.tableAlias}.${p.sourceColumn}`)
    return Boolean(ex && ex.commentedOutInLegacySql && ex.exportHeader === p.exportHeader)
  })

  const catalogIntegrityOk = LEGACY_147_FIELD_CATALOG.length === 147
    && byName.size === 147
    && LEGACY_147_FIELD_CATALOG.every((f, idx) => f.ordinal === idx + 1)
    && EXPECTED_LEGACY_EXPORT_ACTIVE_PROJECTION.length === 91
    && EXPECTED_LEGACY_EXPORT_COMMENTED_PROJECTION.length === 2
    && expectedProjectionAligned

  return {
    statisticalYear,
    windowYears,
    catalogColumnCount: LEGACY_147_FIELD_CATALOG.length,
    uniqueSourceColumnCount: byName.size,
    joinedExtraFieldCount: JOINED_EXPORT_EXTRA_FIELDS.length,
    expectedActiveExportColumnCount: EXPECTED_LEGACY_EXPORT_ACTIVE_PROJECTION.length,
    expectedCommentedExportColumnCount: EXPECTED_LEGACY_EXPORT_COMMENTED_PROJECTION.length,
    actualActiveExportColumnCount: options.sqlContract ? options.sqlContract.activeColumns.length : null,
    actualCommentedExportColumnCount: options.sqlContract ? options.sqlContract.commentedColumns.length : null,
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
      expectedActiveProjection: EXPECTED_LEGACY_EXPORT_ACTIVE_PROJECTION,
      expectedCommentedProjection: EXPECTED_LEGACY_EXPORT_COMMENTED_PROJECTION,
    }),
  }
}
