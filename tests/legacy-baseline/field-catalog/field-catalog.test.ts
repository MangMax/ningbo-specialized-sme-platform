import { describe, expect, it } from 'vitest'
import { auditFieldCatalog } from '../../../tools/legacy-baseline/field-audit.ts'
import {
  JOINED_EXPORT_EXTRA_FIELDS,
  LEGACY_147_FIELD_CATALOG,
  resolveFieldYear,
  resolveStatisticalWindow,
} from '../../../tools/legacy-baseline/field-catalog.ts'
import { parseLegacyExportSql } from '../../../tools/legacy-baseline/sql-contract.ts'

describe('147 physical field catalog and schema/export audit (#945)', () => {
  it('uniquely covers all 147 physical columns with 2023-2027 window for statisticalYear 2026', () => {
    const report = auditFieldCatalog({ statisticalYear: 2026 })

    expect(report.catalogColumnCount).toBe(147)
    expect(report.uniqueSourceColumnCount).toBe(147)
    expect(report.catalogIntegrityOk).toBe(true)
    expect(report.windowYears).toEqual([2023, 2024, 2025, 2026, 2027])
    expect(report.windowResolvedYears).toEqual([2023, 2024, 2025, 2026, 2027])
    expect(resolveStatisticalWindow(2026)).toEqual([2023, 2024, 2025, 2026, 2027])

    // Exact vs interval revenue columns are explicitly distinguished
    const byName = new Map(LEGACY_147_FIELD_CATALOG.map(f => [f.sourceColumn, f]))
    expect(byName.get('revenue_scale_last2year')?.valueKind).toBe('exact')
    expect(resolveFieldYear(byName.get('revenue_scale_last2year')!.yearBasis, 2026)).toBe(2023)
    expect(byName.get('business_income_lastyear')?.valueKind).toBe('interval')
    expect(resolveFieldYear(byName.get('business_income_lastyear')!.yearBasis, 2026)).toBe(2024)
    expect(resolveFieldYear(byName.get('revenue_scale_next2year')!.yearBasis, 2026)).toBe(2027)

    // Qualification vs cultivation boundary is explicitly distinguished
    expect(byName.get('enterprise_type')?.domainBoundary).toBe('qualification')
    expect(byName.get('belong_to_library')?.domainBoundary).toBe('cultivation')
    expect(byName.get('enterprise_grade_last')?.domainBoundary).toBe('cultivation')

    // Unverified units/enums/formulas stay explicitly pending (never guessed)
    expect(byName.get('registered_capital')?.unit).toBe('pending_unit')
    expect(byName.get('investment_project')?.unit).toBe('pending_unit')
    expect(byName.get('two_year_average_revenue_growth')?.disposition).toBe('pending_review')
    expect(byName.get('data_source')?.pendingItems.length).toBeGreaterThan(0)
    expect(byName.get('is_high_tech')?.nullability).toBe('default_zero_unreliable')

    // Extra joined export fields cover 15 mentoring detail columns + 2 commented eci columns
    expect(JOINED_EXPORT_EXTRA_FIELDS.length).toBe(17)
    expect(JOINED_EXPORT_EXTRA_FIELDS.filter(f => !f.commentedOutInLegacySql).length).toBe(15)
    expect(JOINED_EXPORT_EXTRA_FIELDS.filter(f => f.commentedOutInLegacySql).length).toBe(2)
  })

  it('detects schema type drift, missing columns, extra columns, and export header mismatches', () => {
    const schemaColumns = LEGACY_147_FIELD_CATALOG.map(f => ({
      tableName: 'enterprise_zjtx_summary',
      ordinalPosition: f.ordinal,
      columnName: f.sourceColumn,
      columnType: f.sourceColumn === 'investment_project' ? 'varchar(255)' : f.sourceType,
      isNullable: 'YES',
      columnDefault: null,
      columnComment: '',
    })).filter(c => c.columnName !== 'recommended_batch')

    schemaColumns.push({
      tableName: 'enterprise_zjtx_summary',
      ordinalPosition: 148,
      columnName: 'unexpected_col',
      columnType: 'text',
      isNullable: 'YES',
      columnDefault: null,
      columnComment: '',
    })

    const contract = parseLegacyExportSql(`
      SELECT
        ezs.county AS \`区县错误别名\`,
        r1.mentoring_time AS \`辅导时间（第一轮）\`
      FROM enterprise_zjtx_summary AS ezs
    `)

    const report = auditFieldCatalog({ schemaColumns, sqlContract: contract, statisticalYear: 2026 })
    expect(report.schemaComparisonPerformed).toBe(true)
    expect(report.schemaDrifts).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceColumn: 'investment_project', kind: 'type_mismatch' }),
      expect.objectContaining({ sourceColumn: 'recommended_batch', kind: 'missing_in_snapshot' }),
      expect.objectContaining({ sourceColumn: 'unexpected_col', kind: 'extra_in_snapshot' }),
    ]))
    expect(report.exportComparisonPerformed).toBe(true)
    expect(report.exportDrifts).toEqual([
      {
        sourceExpr: 'ezs.county',
        headerAlias: '区县错误别名',
        commentedOut: false,
        reason: 'header_mismatch',
        expectedHeader: '区县',
      },
    ])
  })
})
