import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { USCC_ALPHABET, USCC_WEIGHTS } from '../../../layers/core/lib/enterprise-uscc.ts'
import {
  evaluateLegacyExportRows,
  type FrozenLegacySnapshot,
} from '../../../tools/legacy-baseline/baseline.ts'
import {
  reconcileExportDatasets,
  type ExportTableDataset,
} from '../../../tools/legacy-baseline/reconcile.ts'
import { parseLegacyExportSql } from '../../../tools/legacy-baseline/sql-contract.ts'

const CLI_PATH = resolve(fileURLToPath(new URL('../../../tools/legacy-baseline/cli.ts', import.meta.url)))

const SQL_FIXTURE = `
SELECT
    ezs.enterprise_name AS \`企业名称\`,
    ezs.credit_code AS \`统一社会信用代码\`,
    ezs.revenue_scale_lastyear AS \`2024营收规模（万）\`,
    ezs.business_income_lastyear AS \`2024年营业收入（区间）\`,
    ezs.remark AS \`备注\`,
    r1.mentoring_time AS \`辅导时间（第一轮）\`,
    r1.issue_description AS \`存在问题（第一轮）\`,
    r2.issue_description AS \`存在问题（第二轮）\`
FROM enterprise_zjtx_summary AS ezs
LEFT JOIN enterprise_mentoring AS em
    ON em.id = (
        SELECT em2.id
        FROM enterprise_mentoring AS em2
        WHERE em2.social_credit_code = ezs.credit_code
          AND em2.declare_year IS NOT NULL
        ORDER BY em2.declare_year DESC, em2.id DESC
        LIMIT 1
    )
LEFT JOIN enterprise_mentoring_detail_ai AS r1
    ON r1.id = (
        SELECT ai1.id
        FROM enterprise_mentoring_detail_ai AS ai1
        WHERE ai1.enterprise_mentoring_id = em.id
          AND ai1.mentoring_round = 1
        ORDER BY ai1.mentoring_time DESC, ai1.id DESC
        LIMIT 1
    )
LEFT JOIN enterprise_mentoring_detail_ai AS r2
    ON r2.id = (
        SELECT ai2.id
        FROM enterprise_mentoring_detail_ai AS ai2
        WHERE ai2.enterprise_mentoring_id = em.id
          AND ai2.mentoring_round = 2
        ORDER BY ai2.mentoring_time DESC, ai2.id DESC
        LIMIT 1
    )
LEFT JOIN enterprise_cultivation_info AS eci
    ON eci.credit_code = ezs.credit_code
`

function buildComplexSnapshot(): FrozenLegacySnapshot {
  return {
    metadata: {
      connectionName: 'local',
      database: 'nb_zjtx',
      capturedAt: '2026-12-06T00:00:00.000Z',
      statisticalYear: 2026,
    },
    schemaColumns: [],
    summaryRows: [
      // Enterprise 1: multi-library in eci (expands to 2 rows in raw SQL) + tied mentoring_time in round 1
      { id: 1, enterprise_name: '合成多库企业', credit_code: 'USCC_A', revenue_scale_lastyear: '1200.50', business_income_lastyear: '1000万-5000万', remark: null },
      // Enterprise 2: latest declare_year (2027) has NO rounds -> shadows 2026 round 1 (empty round in latest year)
      { id: 2, enterprise_name: '合成最新年空轮次企业', credit_code: 'USCC_B', revenue_scale_lastyear: '500.00', business_income_lastyear: '4000万以下', remark: '正常备注' },
      // Enterprise 3: blank credit_code
      { id: 3, enterprise_name: '合成无码企业', credit_code: null, revenue_scale_lastyear: null, business_income_lastyear: null, remark: null },
    ],
    mentoringRows: [
      { id: 10, social_credit_code: 'USCC_A', declare_year: 2026 },
      { id: 20, social_credit_code: 'USCC_B', declare_year: 2026 },
      { id: 21, social_credit_code: 'USCC_B', declare_year: 2027 },
    ],
    mentoringDetailAiRows: [
      // Tied mentoring_time on round 1 -> id 102 wins over id 101
      { id: 101, enterprise_mentoring_id: 10, mentoring_round: 1, mentoring_time: '2026-04-01 10:00:00', issue_description: '旧ID问题', next_step_suggestion: null, organizer_opinion: null, department_opinion: null },
      { id: 102, enterprise_mentoring_id: 10, mentoring_round: 1, mentoring_time: '2026-04-01 10:00:00', issue_description: '新ID问题胜出', next_step_suggestion: null, organizer_opinion: null, department_opinion: null },
      // Round 1 exists on 2026 (em.id=20), but 2027 (em.id=21) has NO rounds -> must output NULL!
      { id: 201, enterprise_mentoring_id: 20, mentoring_round: 1, mentoring_time: '2026-02-01', issue_description: '被2027空申报遮蔽', next_step_suggestion: null, organizer_opinion: null, department_opinion: null },
    ],
    cultivationInfoRows: [
      { id: 1, credit_code: 'USCC_A' },
      { id: 2, credit_code: 'USCC_A' },
      { id: 3, credit_code: 'USCC_B' },
    ],
  }
}

function toDataset(snapshot: FrozenLegacySnapshot, includeEciExpansion: boolean): ExportTableDataset {
  const contract = parseLegacyExportSql(SQL_FIXTURE, 2026)
  const rows = evaluateLegacyExportRows(snapshot, contract, { includeEciExpansion, sortBy: 'raw_joined' })
  return {
    headers: contract.activeHeaders,
    rows: rows.map(r => ({
      enterpriseKey: r.normalizedCreditCode ? `USCC:${r.normalizedCreditCode}` : `BLANK_EZS_ID:${r.ezsId}`,
      rowId: `${r.ezsId}:${r.eciId ?? 0}`,
      ezsId: r.ezsId,
      eciId: r.eciId,
      cells: r.cells,
    })),
  }
}

describe('one-enterprise-per-row, latest-mentoring, and cell-level reconciliation (#946)', () => {
  it('passes on identical frozen snapshot while separating known legacy eci expansion from new regressions', () => {
    const snap = buildComplexSnapshot()
    const rawJoined = toDataset(snap, true)
    const onePerRow = toDataset(snap, false)

    // Verify latest-year empty-round shadowing and tied-time id DESC winner
    const rowA = onePerRow.rows.find(r => r.enterpriseKey === 'USCC:USCC_A')
    expect(rowA?.cells['存在问题（第一轮）']).toBe('新ID问题胜出')
    const rowB = onePerRow.rows.find(r => r.enterpriseKey === 'USCC:USCC_B')
    expect(rowB?.cells['存在问题（第一轮）']).toBeNull()

    // Raw joined has 4 rows (1 extra from eci), one-per-row has 3 rows
    expect(rawJoined.rows.length).toBe(4)
    expect(onePerRow.rows.length).toBe(3)

    // Without known legacy rule, baseline eci duplicate is flagged as regression
    const strictResult = reconcileExportDatasets(rawJoined, onePerRow)
    expect(strictResult.summary.passed).toBe(false)
    expect(strictResult.summary.duplicateKeys.baselineDuplicateKeyCount).toBe(1)
    expect(strictResult.summary.duplicateKeys.newRegressionDuplicateCount).toBe(1)

    // With known legacy eci rule, known legacy duplicate is separated and reconciliation passes with 0 cell diffs
    const knownRuleResult = reconcileExportDatasets(rawJoined, onePerRow, {
      expectedEnterpriseKeys: ['USCC:USCC_A', 'USCC:USCC_B', 'BLANK_EZS_ID:3'],
      knownLegacyRules: [{
        id: 'legacy-eci-expansion',
        category: 'eci_expansion_duplicate',
        description: 'eci 1:N expansion in legacy SQL',
      }],
    })
    expect(knownRuleResult.summary.passed).toBe(true)
    expect(knownRuleResult.summary.duplicateKeys.knownLegacyDuplicateCount).toBe(1)
    expect(knownRuleResult.summary.duplicateKeys.newRegressionDuplicateCount).toBe(0)
    expect(knownRuleResult.summary.cellComparison.totalDiffCount).toBe(0)
  })

  it('catches single-cell mutations across numeric, NULL-vs-empty-string, interval, header order, and separates known vs new diffs', () => {
    const snap = buildComplexSnapshot()
    const baseline = toDataset(snap, false)
    const mutated: ExportTableDataset = {
      headers: [...baseline.headers],
      rows: baseline.rows.map(r => ({
        ...r,
        cells: { ...r.cells },
      })),
    }

    const rowA = mutated.rows.find(r => r.enterpriseKey === 'USCC:USCC_A')!
    rowA.cells['2024营收规模（万）'] = '1200.51' // numeric value mismatch
    rowA.cells['2024年营业收入（区间）'] = '5000万-1亿' // interval mismatch
    rowA.cells['备注'] = '' // NULL vs empty string

    const res = reconcileExportDatasets(baseline, mutated, {
      knownLegacyRules: [{
        id: 'known-interval-diff',
        category: 'cell_header_exception',
        header: '2024年营业收入（区间）',
        description: 'Known interval format rule',
      }],
    })

    expect(res.summary.passed).toBe(false)
    expect(res.summary.cellComparison.totalDiffCount).toBe(3)
    expect(res.summary.cellComparison.knownLegacyDiffCount).toBe(1)
    expect(res.summary.cellComparison.newRegressionDiffCount).toBe(2)
    expect(res.summary.cellComparison.diffCountsByKind.numeric_value_mismatch).toBe(1)
    expect(res.summary.cellComparison.diffCountsByKind.interval_mismatch).toBe(1)
    expect(res.summary.cellComparison.diffCountsByKind.null_vs_empty_string).toBe(1)

    // Summary must NOT leak raw enterprise names or raw cell values
    const serializedSummary = JSON.stringify(res.summary)
    expect(serializedSummary).not.toContain('合成多库企业')
    expect(serializedSummary).not.toContain('1200.51')
    expect(serializedSummary).not.toContain('5000万-1亿')
  })

  it('catches both-sides-missing keys, both-sides-duplicate keys, candidate-only duplicate, and header order drift', () => {
    const snap = buildComplexSnapshot()
    const baseline = toDataset(snap, false)
    const candidate: ExportTableDataset = {
      // Swap first two headers
      headers: [baseline.headers[1]!, baseline.headers[0]!, ...baseline.headers.slice(2)],
      rows: [
        ...baseline.rows.map(r => ({ ...r, cells: { ...r.cells } })),
        // Deliberately duplicate USCC_B on candidate side
        { ...baseline.rows[1]!, cells: { ...baseline.rows[1]!.cells } },
      ],
    }
    // Also duplicate USCC_B on baseline side to verify both-sides-duplicate detection!
    const baselineWithDup: ExportTableDataset = {
      headers: baseline.headers,
      rows: [
        ...baseline.rows,
        { ...baseline.rows[1]!, cells: { ...baseline.rows[1]!.cells } },
      ],
    }

    const res = reconcileExportDatasets(baselineWithDup, candidate, {
      expectedEnterpriseKeys: ['USCC:USCC_A', 'USCC:USCC_B', 'BLANK_EZS_ID:3', 'USCC:MISSING_ON_BOTH'],
    })

    expect(res.summary.passed).toBe(false)
    expect(res.summary.headerOrder.exactMatch).toBe(false)
    expect(res.summary.headerOrder.orderMismatches.length).toBe(2)
    expect(res.summary.enterpriseSet.bothSidesMissingCount).toBe(1)
    expect(res.summary.duplicateKeys.bothSidesDuplicateKeyCount).toBe(1)
    expect(res.summary.duplicateKeys.candidateDuplicateKeyCount).toBe(1)
  })

  it('catches row-order swaps, number-vs-string type changes, missing-field vs NULL, large-decimal precision loss, invalid ECI expansion, and unexpected shared keys', () => {
    const h = 'v'
    const row = (key: string, value: unknown, rowId = key) => ({
      enterpriseKey: key,
      rowId,
      cells: { [h]: value },
    })
    const tbl = (rows: ExportTableDataset['rows']): ExportTableDataset => ({ headers: [h], rows })
    const A = row('A', 1, '1:1')
    const B = row('B', 2, '2:1')
    const opt = { expectedEnterpriseKeys: ['A', 'B'] }

    // 1. Row order swap
    const rowSwap = reconcileExportDatasets(tbl([A, B]), tbl([B, A]), opt)
    expect(rowSwap.summary.passed).toBe(false)
    expect(rowSwap.summary.rowOrder.exactMatch).toBe(false)

    // 2. Number vs string type mismatch
    const changedType = reconcileExportDatasets(tbl([A, B]), tbl([row('A', '1', '1:1'), B]), opt)
    expect(changedType.summary.passed).toBe(false)
    expect(changedType.summary.cellComparison.totalDiffCount).toBe(1)
    expect(changedType.summary.cellComparison.diffCountsByKind.type_mismatch).toBe(1)

    // 3. Missing field vs explicit NULL
    const missingAndNull = reconcileExportDatasets(
      tbl([{ ...A, cells: { [h]: null } }, B]),
      tbl([{ ...A, cells: {} }, B]),
      opt,
    )
    expect(missingAndNull.summary.passed).toBe(false)
    expect(missingAndNull.summary.cellComparison.totalDiffCount).toBe(1)
    expect(missingAndNull.summary.cellComparison.diffCountsByKind.missing_field_vs_null).toBe(1)

    // 4. Large decimal beyond IEEE-754 safe integer precision (2^53)
    const preciseDecimal = reconcileExportDatasets(
      tbl([row('A', '9007199254740992.00', '1:1'), B]),
      tbl([row('A', '9007199254740992.01', '1:1'), B]),
      { ...opt, headerValueKinds: new Map([[h, 'exact']]) },
    )
    expect(preciseDecimal.summary.passed).toBe(false)
    expect(preciseDecimal.summary.cellComparison.totalDiffCount).toBe(1)
    expect(preciseDecimal.summary.cellComparison.diffCountsByKind.numeric_value_mismatch).toBe(1)

    // 5. Unrelated duplicate with non-matching rule hash AND different value AND same ECI key must NOT be waived
    const unrelatedDup = reconcileExportDatasets(
      tbl([A, row('A', 999, '1:1'), B]),
      tbl([A, B]),
      {
        ...opt,
        knownLegacyRules: [{
          id: 'eci',
          category: 'eci_expansion_duplicate',
          enterpriseKeyHash: 'not-A',
          description: 'narrow rule for a different enterprise',
        }],
      },
    )
    expect(unrelatedDup.summary.passed).toBe(false)
    expect(unrelatedDup.summary.duplicateKeys.knownLegacyDuplicateCount).toBe(0)
    expect(unrelatedDup.summary.duplicateKeys.newRegressionDuplicateCount).toBe(1)

    // 6. Duplicate with distinct ECI keys but differing cell values must NOT be waived
    const differingValueDup = reconcileExportDatasets(
      tbl([A, row('A', 999, '1:2'), B]),
      tbl([A, B]),
      {
        ...opt,
        knownLegacyRules: [{
          id: 'eci-all',
          category: 'eci_expansion_duplicate',
          description: 'general eci expansion rule',
        }],
      },
    )
    expect(differingValueDup.summary.passed).toBe(false)
    expect(differingValueDup.summary.duplicateKeys.knownLegacyDuplicateCount).toBe(0)
    expect(differingValueDup.summary.duplicateKeys.newRegressionDuplicateCount).toBe(1)

    // 7. Unexpected shared key outside expectedEnterpriseKeys must fail
    const unexpectedShared = reconcileExportDatasets(
      tbl([A, B, row('C', 1, '3:1')]),
      tbl([A, B, row('C', 1, '3:1')]),
      opt,
    )
    expect(unexpectedShared.summary.passed).toBe(false)
    expect(unexpectedShared.summary.enterpriseSet.unexpectedSharedCount).toBe(1)
  })

  it('enforces strict CLI flags, consumes coreMerges in identity CLI, and exits non-zero on reconcile regressions', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'legacy-cli-test-'))
    try {
      const runCli = (...args: string[]) =>
        spawnSync('node', [CLI_PATH, ...args], { encoding: 'utf8' })

      // 1. Unknown flag must fail non-zero
      const unknownFlag = runCli('reconcile', '--bogus-flag', 'x')
      expect(unknownFlag.status).not.toBe(0)

      // 2. Missing candidate file must fail non-zero
      const refPath = join(tempDir, 'ref.json')
      const candPath = join(tempDir, 'cand.json')
      const badCandPath = join(tempDir, 'bad-cand.json')
      const keysPath = join(tempDir, 'keys.json')
      const baseDataset: ExportTableDataset = {
        headers: ['企业名称', '备注'],
        rows: [
          { enterpriseKey: 'USCC:A', rowId: '1:1', ezsId: 1, eciId: 1, cells: { 企业名称: '甲', 备注: null } },
          { enterpriseKey: 'USCC:A', rowId: '1:2', ezsId: 1, eciId: 2, cells: { 企业名称: '甲', 备注: null } },
        ],
      }
      const goodCandidate: ExportTableDataset = {
        headers: ['企业名称', '备注'],
        rows: [
          { enterpriseKey: 'USCC:A', rowId: '1:0', ezsId: 1, eciId: null, cells: { 企业名称: '甲', 备注: null } },
        ],
      }
      const badCandidate: ExportTableDataset = {
        headers: ['企业名称', '备注'],
        rows: [
          { enterpriseKey: 'USCC:A', rowId: '1:0', ezsId: 1, eciId: null, cells: { 企业名称: '甲', 备注: '' } },
        ],
      }
      writeFileSync(refPath, JSON.stringify(baseDataset), 'utf8')
      writeFileSync(candPath, JSON.stringify(goodCandidate), 'utf8')
      writeFileSync(badCandPath, JSON.stringify(badCandidate), 'utf8')
      writeFileSync(keysPath, JSON.stringify(['USCC:A']), 'utf8')

      const missingFile = runCli('reconcile', '--reference', refPath, '--candidate', join(tempDir, 'nonexistent.json'))
      expect(missingFile.status).not.toBe(0)

      // 3. Reconcile pass exits 0
      const passRun = runCli('reconcile', '--reference', refPath, '--candidate', candPath, '--expected-keys', keysPath, '--allow-eci-expansion')
      expect(passRun.status).toBe(0)
      expect(JSON.parse(passRun.stdout).passed).toBe(true)

      // 4. Reconcile regression exits non-zero (1)
      const failRun = runCli('reconcile', '--reference', refPath, '--candidate', badCandPath, '--expected-keys', keysPath, '--allow-eci-expansion')
      expect(failRun.status).toBe(1)
      expect(JSON.parse(failRun.stdout).passed).toBe(false)

      // 5. Identity CLI consumes coreMerges and rejects invalid lead-list ownership
      const pre = '91330200MA0000010'
      const rem = (31 - ([...pre].reduce((s, c, i) => s + USCC_ALPHABET.indexOf(c) * USCC_WEIGHTS[i]!, 0) % 31)) % 31
      const validCode = pre + USCC_ALPHABET[rem]
      const snapPath = join(tempDir, 'snap.json')
      const corePath = join(tempDir, 'core.json')
      const detailPath = join(tempDir, 'detail.json')
      writeFileSync(snapPath, JSON.stringify({
        metadata: { connectionName: 'test', database: 'test', capturedAt: '2026-12-06T00:00:00.000Z', statisticalYear: 2026 },
        schemaColumns: [],
        summaryRows: [{ id: 1, credit_code: validCode, enterprise_name: 'B', clue_source_1: 'synthetic' }],
        cultivationInfoRows: [],
        mentoringRows: [],
        mentoringDetailAiRows: [],
      }), 'utf8')
      writeFileSync(corePath, JSON.stringify({
        coreEnterprises: [
          { id: 2, name: 'B', usccNorm: validCode },
          { id: 3, name: 'C', usccNorm: null },
        ],
        coreMerges: [{ fromEnterpriseId: 2, intoEnterpriseId: 3 }],
        leadListVersions: [{ id: 11, series: 's', channelCode: 'c', listTypeCode: 't', acquiredOn: '2026-01-01' }],
        leadListSources: [{ id: 10, versionId: 12, fileId: 13, sourceLabel: 'bad' }],
        leadListRows: [{ id: 14, versionId: 11, sourceId: 10, enterpriseId: 999, uscc: validCode, name: 'B', rowNumber: 1 }],
      }), 'utf8')

      const idRun = runCli('identity', '--snapshot', snapPath, '--core-ref', corePath, '--out-detail', detailPath)
      expect(idRun.status).toBe(0)
      const detail = JSON.parse(readFileSync(detailPath, 'utf8'))
      expect(detail.linkedRows[0].canonicalEnterpriseId).toBe(3)
      expect(detail.linkedRows[0].leadSources).toEqual([])
      expect(detail.linkedRows[0].leadSourceStatus).toBe('lead_list_integrity_conflict')
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('preserves exact numeric literals across JSON and NDJSON inputs in default, strict, and mixed string/number modes (#946)', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'legacy-exact-json-num-'))
    try {
      const runCli = (...args: string[]) =>
        spawnSync('node', [CLI_PATH, ...args], { encoding: 'utf8' })

      const keysPath = join(tempDir, 'keys.json')
      writeFileSync(keysPath, JSON.stringify(['A']), 'utf8')

      const writeJsonCase = (name: string, header: string, rawCellLiteral: string): string => {
        const p = join(tempDir, `${name}.json`)
        writeFileSync(p, `{"headers":[${JSON.stringify(header)}],"rows":[{"enterpriseKey":"A","rowId":"1:1","cells":{${JSON.stringify(header)}:${rawCellLiteral}}}]}\n`, 'utf8')
        return p
      }
      const writeNdjsonCase = (name: string, header: string, rawCellLiteral: string): string => {
        const p = join(tempDir, `${name}.ndjson`)
        writeFileSync(
          p,
          `{"__meta":true,"headers":[${JSON.stringify(header)}]}\n{"enterpriseKey":"A","rowId":"1:1","cells":{${JSON.stringify(header)}:${rawCellLiteral}}}\n`,
          'utf8',
        )
        return p
      }

      const col = '2024营收规模（万）'
      const num00Json = writeJsonCase('num00', col, '9007199254740992.00')
      const num01Json = writeJsonCase('num01', col, '9007199254740992.01')
      const numIntJson = writeJsonCase('numInt', col, '9007199254740992')
      const str00Json = writeJsonCase('str00', col, '"9007199254740992.00"')
      const str01Json = writeJsonCase('str01', col, '"9007199254740992.01"')

      const num00Ndjson = writeNdjsonCase('num00', col, '9007199254740992.00')
      const num01Ndjson = writeNdjsonCase('num01', col, '9007199254740992.01')
      const str00Ndjson = writeNdjsonCase('str00', col, '"9007199254740992.00"')

      // 1. Number vs Number differing by 0.01 beyond 2^53: MUST FAIL in BOTH default and strict modes (JSON & NDJSON)
      for (const [ref, can] of [[num00Json, num01Json], [num00Ndjson, num01Ndjson]] as const) {
        for (const extra of [[], ['--strict-numeric-format']] as const) {
          const res = runCli('reconcile', '--reference', ref, '--candidate', can, '--expected-keys', keysPath, ...extra)
          expect(res.status).toBe(1)
          const sum = JSON.parse(res.stdout)
          expect(sum.passed).toBe(false)
          expect(sum.cellComparison.diffCountsByKind.numeric_value_mismatch).toBe(1)
          expect(sum.cellComparison.newRegressionDiffCount).toBe(1)
        }
      }

      // 2. Mixed String vs Number differing by 0.01 beyond 2^53: MUST FAIL in BOTH default and strict modes (both directions, JSON & NDJSON)
      for (const [ref, can] of [[str00Json, num01Json], [num00Json, str01Json], [str00Ndjson, num01Ndjson]] as const) {
        for (const extra of [[], ['--strict-numeric-format']] as const) {
          const res = runCli('reconcile', '--reference', ref, '--candidate', can, '--expected-keys', keysPath, ...extra)
          expect(res.status).toBe(1)
          const sum = JSON.parse(res.stdout)
          expect(sum.passed).toBe(false)
          expect(sum.cellComparison.diffCountsByKind.numeric_value_mismatch).toBe(1)
          expect(sum.cellComparison.diffCountsByKind.numeric_format_only_diff).toBe(0)
        }
      }

      // 3. Mixed String vs Number with EQUAL exact value beyond 2^53: default passes (format-only), strict fails
      const mixedEqDefault = runCli('reconcile', '--reference', str00Json, '--candidate', num00Json, '--expected-keys', keysPath)
      expect(mixedEqDefault.status).toBe(0)
      expect(JSON.parse(mixedEqDefault.stdout).cellComparison.diffCountsByKind.numeric_format_only_diff).toBe(1)

      const mixedEqStrict = runCli('reconcile', '--reference', str00Json, '--candidate', num00Json, '--expected-keys', keysPath, '--strict-numeric-format')
      expect(mixedEqStrict.status).toBe(1)
      expect(JSON.parse(mixedEqStrict.stdout).cellComparison.diffCountsByKind.numeric_format_only_diff).toBe(1)

      // 4. Number vs Number with equal exact value but different lexical scale (9007199254740992.00 vs 9007199254740992): default passes, strict fails
      const scaleDefault = runCli('reconcile', '--reference', num00Json, '--candidate', numIntJson, '--expected-keys', keysPath)
      expect(scaleDefault.status).toBe(0)
      const scaleStrict = runCli('reconcile', '--reference', num00Json, '--candidate', numIntJson, '--expected-keys', keysPath, '--strict-numeric-format')
      expect(scaleStrict.status).toBe(1)

      // 5. Identical large numeric literals pass in both default and strict modes
      const exactMatchStrict = runCli('reconcile', '--reference', num00Json, '--candidate', num00Json, '--expected-keys', keysPath, '--strict-numeric-format')
      expect(exactMatchStrict.status).toBe(0)
      expect(JSON.parse(exactMatchStrict.stdout).cellComparison.totalDiffCount).toBe(0)

      // 6. Non-exact column with distinct large JSON integers beyond 2^53 must also fail
      const rawA = writeJsonCase('nonExactA', 'v', '9007199254740992')
      const rawB = writeJsonCase('nonExactB', 'v', '9007199254740993')
      const nonExactRes = runCli('reconcile', '--reference', rawA, '--candidate', rawB, '--expected-keys', keysPath)
      expect(nonExactRes.status).toBe(1)
      expect(JSON.parse(nonExactRes.stdout).cellComparison.diffCountsByKind.value_mismatch).toBe(1)
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
