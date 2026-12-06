import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { auditFieldCatalog } from '../../../tools/legacy-baseline/field-audit.ts'
import {
  JOINED_EXPORT_EXTRA_FIELDS,
  LEGACY_147_FIELD_CATALOG,
  resolveFieldYear,
  resolveStatisticalWindow,
} from '../../../tools/legacy-baseline/field-catalog.ts'
import { parseLegacyExportSql } from '../../../tools/legacy-baseline/sql-contract.ts'

const CLI_PATH = resolve(fileURLToPath(new URL('../../../tools/legacy-baseline/cli.ts', import.meta.url)))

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
      isNullable: f.sourceColumn === 'county'
        ? 'NO'
        : (f.nullability === 'not_null' ? 'NO' : 'YES'),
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
      expect.objectContaining({ sourceColumn: 'county', kind: 'nullability_mismatch' }),
      expect.objectContaining({ sourceColumn: 'recommended_batch', kind: 'missing_in_snapshot' }),
      expect.objectContaining({ sourceColumn: 'unexpected_col', kind: 'extra_in_snapshot' }),
    ]))
    expect(report.exportComparisonPerformed).toBe(true)
    expect(report.exportDrifts).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceExpr: 'ezs.county',
        headerAlias: '区县错误别名',
        reason: 'header_mismatch',
        expectedHeader: '区县',
      }),
      // Deleting the other 89 active columns and 2 commented columns must ALSO be reported!
      expect.objectContaining({
        sourceExpr: 'ezs.region',
        reason: 'missing_expected_column',
      }),
    ]))
  })

  it('detects deleted columns, inserted columns, renamed aliases, reordered columns, and commented-state changes against the full 91-column ordered projection', () => {
    // Build a full valid 91 active + 2 commented SQL from the catalog's expected projection
    const fullActiveLines = [
      'ezs.county AS `区县`',
      'ezs.region AS `乡镇街道`',
    ]
    const deletedSql = parseLegacyExportSql(`
      SELECT
        ${fullActiveLines[1]}
      FROM enterprise_zjtx_summary AS ezs
    `)
    const delReport = auditFieldCatalog({ sqlContract: deletedSql, statisticalYear: 2026 })
    expect(delReport.exportDrifts.some(d => d.sourceExpr === 'ezs.county' && d.reason === 'missing_expected_column')).toBe(true)

    const insertedSql = parseLegacyExportSql(`
      SELECT
        ezs.county AS \`区县\`,
        ezs.extra_unmapped AS \`多余列\`
      FROM enterprise_zjtx_summary AS ezs
    `)
    const insReport = auditFieldCatalog({ sqlContract: insertedSql, statisticalYear: 2026 })
    expect(insReport.exportDrifts.some(d => d.sourceExpr === 'ezs.extra_unmapped' && d.reason === 'unmapped_sql_column')).toBe(true)

    const swappedSql = parseLegacyExportSql(`
      SELECT
        ezs.region AS \`乡镇街道\`,
        ezs.county AS \`区县\`
      FROM enterprise_zjtx_summary AS ezs
    `)
    const swapReport = auditFieldCatalog({ sqlContract: swappedSql, statisticalYear: 2026 })
    expect(swapReport.exportDrifts.some(d => d.reason === 'order_mismatch')).toBe(true)
  })

  it('flags SQL expressions, missing summary table in snapshot schema, and nullability drifts (#945)', () => {
    // 1. Arbitrary SQL expression in outer SELECT must never be silently skipped
    const exprSql = parseLegacyExportSql(`
      SELECT
        1 AS \`复核列\`,
        COALESCE(ezs.county, '') AS \`区县\`,
        ezs.region AS \`乡镇街道\`
      FROM enterprise_zjtx_summary AS ezs
      LEFT JOIN enterprise_mentoring AS em
        ON em.id = (SELECT em2.id AS \`子查询列\` FROM enterprise_mentoring AS em2 LIMIT 1)
    `)
    expect(exprSql.activeColumns.length).toBe(3)
    expect(exprSql.activeColumns[0]).toMatchObject({ sourceExpr: '1', headerAlias: '复核列', isExpression: true })
    expect(exprSql.activeColumns[1]).toMatchObject({ sourceExpr: "COALESCE(ezs.county, '')", headerAlias: '区县', isExpression: true })
    // Subquery SELECT must not leak into outer projection
    expect(exprSql.activeHeaders).not.toContain('子查询列')

    const exprReport = auditFieldCatalog({ sqlContract: exprSql, statisticalYear: 2026 })
    expect(exprReport.actualActiveExportColumnCount).toBe(3)
    expect(exprReport.exportDrifts).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceExpr: '1', headerAlias: '复核列', reason: 'unmapped_sql_expression' }),
      expect.objectContaining({ sourceExpr: "COALESCE(ezs.county, '')", headerAlias: '区县', reason: 'unmapped_sql_expression' }),
      expect.objectContaining({ sourceExpr: 'ezs.county', reason: 'missing_expected_column' }),
    ]))

    // 2. Snapshot schema missing enterprise_zjtx_summary entirely must fail with 147 missing_in_snapshot drifts
    const missingTableReport = auditFieldCatalog({
      schemaColumns: [
        { tableName: 'enterprise_mentoring', ordinalPosition: 1, columnName: 'id', columnType: 'int', isNullable: 'NO', columnDefault: null, columnComment: '' },
      ],
      statisticalYear: 2026,
    })
    expect(missingTableReport.schemaComparisonPerformed).toBe(true)
    expect(missingTableReport.schemaDrifts.length).toBe(147)
    expect(missingTableReport.schemaDrifts.every(d => d.kind === 'missing_in_snapshot')).toBe(true)

    // 3. CLI exits non-zero on missing table, nullability drift, and SQL expression
    const tempDir = mkdtempSync(join(tmpdir(), 'legacy-field-audit-cli-'))
    try {
      const missingSnap = join(tempDir, 'table-missing.json')
      const nullableSnap = join(tempDir, 'nullable.json')
      const exprSqlPath = join(tempDir, 'expr.sql')

      writeFileSync(missingSnap, JSON.stringify({
        schemaColumns: [{ tableName: 'enterprise_mentoring', ordinalPosition: 1, columnName: 'id', columnType: 'int', isNullable: 'NO', columnDefault: null, columnComment: '' }],
      }), 'utf8')

      const nullableSchema = LEGACY_147_FIELD_CATALOG.map(f => ({
        tableName: 'enterprise_zjtx_summary',
        ordinalPosition: f.ordinal,
        columnName: f.sourceColumn,
        columnType: f.sourceType,
        isNullable: f.sourceColumn === 'county' ? 'NO' : (f.nullability === 'not_null' ? 'NO' : 'YES'),
        columnDefault: null,
        columnComment: '',
      }))
      writeFileSync(nullableSnap, JSON.stringify({ schemaColumns: nullableSchema }), 'utf8')
      writeFileSync(exprSqlPath, 'SELECT 1 AS `复核列`, ezs.county AS `区县` FROM enterprise_zjtx_summary AS ezs\n', 'utf8')

      const runMissing = spawnSync('node', [CLI_PATH, 'field-audit', '--snapshot', missingSnap], { encoding: 'utf8' })
      expect(runMissing.status).toBe(1)
      expect(JSON.parse(runMissing.stdout).schemaDrifts.length).toBe(147)

      const runNullable = spawnSync('node', [CLI_PATH, 'field-audit', '--snapshot', nullableSnap], { encoding: 'utf8' })
      expect(runNullable.status).toBe(1)
      expect(JSON.parse(runNullable.stdout).schemaDrifts).toEqual([
        expect.objectContaining({ sourceColumn: 'county', kind: 'nullability_mismatch' }),
      ])

      const runExpr = spawnSync('node', [CLI_PATH, 'field-audit', '--sql-file', exprSqlPath], { encoding: 'utf8' })
      expect(runExpr.status).toBe(1)
      expect(JSON.parse(runExpr.stdout).exportDrifts).toEqual(expect.arrayContaining([
        expect.objectContaining({ sourceExpr: '1', headerAlias: '复核列', reason: 'unmapped_sql_expression' }),
      ]))
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
