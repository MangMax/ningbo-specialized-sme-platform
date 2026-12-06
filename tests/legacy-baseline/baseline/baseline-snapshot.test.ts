import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildBaselineSummary,
  compareSnapshotsForRevisionMatch,
  evaluateLegacyExportRows,
  executeLegacySqlReferenceFromDbx,
  type FrozenLegacySnapshot,
} from '../../../tools/legacy-baseline/baseline.ts'
import { assertReadOnlySql, DbxReadOnlyClient } from '../../../tools/legacy-baseline/dbx-client.ts'
import { assertOffGitOutputPath } from '../../../tools/legacy-baseline/privacy-guard.ts'
import { parseLegacyExportSql } from '../../../tools/legacy-baseline/sql-contract.ts'

const SAMPLE_SQL = `
SELECT
    ezs.county AS \`区县\`,
    ezs.enterprise_name AS \`企业名称\`,
    ezs.credit_code AS \`统一社会信用代码\`,
    r1.mentoring_time AS \`辅导时间（第一轮）\`,
    r1.issue_description AS \`存在问题（第一轮）\`
#   eci.little_giant_batch AS \`培育批次\`,
#   eci.xiaojuren_remark AS \`小巨人备注\`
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
LEFT JOIN enterprise_cultivation_info AS eci
    ON eci.credit_code = ezs.credit_code
`

function makeSyntheticSnapshot(): FrozenLegacySnapshot {
  return {
    metadata: {
      connectionName: 'local',
      database: 'nb_zjtx',
      capturedAt: '2026-12-06T00:00:00.000Z',
      statisticalYear: 2026,
    },
    schemaColumns: [
      { tableName: 'enterprise_zjtx_summary', ordinalPosition: 1, columnName: 'id', columnType: 'int', isNullable: 'NO', columnDefault: null, columnComment: '' },
      { tableName: 'enterprise_zjtx_summary', ordinalPosition: 2, columnName: 'county', columnType: 'text', isNullable: 'YES', columnDefault: null, columnComment: '区县' },
      { tableName: 'enterprise_zjtx_summary', ordinalPosition: 3, columnName: 'enterprise_name', columnType: 'varchar(255)', isNullable: 'YES', columnDefault: null, columnComment: '企业名称' },
      { tableName: 'enterprise_zjtx_summary', ordinalPosition: 4, columnName: 'credit_code', columnType: 'varchar(255)', isNullable: 'YES', columnDefault: null, columnComment: '统一社会信用代码' },
    ],
    summaryRows: [
      { id: 10, county: '海曙区', enterprise_name: '合成企业甲', credit_code: '91330200MA20000101' },
      { id: 20, county: '鄞州区', enterprise_name: '合成企业乙', credit_code: '91330200MA20000202' },
      { id: 30, county: '镇海区', enterprise_name: '合成无码企业丙', credit_code: null },
    ],
    mentoringRows: [
      { id: 101, social_credit_code: '91330200MA20000101', declare_year: 2025 },
      { id: 102, social_credit_code: '91330200MA20000101', declare_year: 2026 },
      { id: 103, social_credit_code: '91330200MA20000101', declare_year: 2026 },
    ],
    mentoringDetailAiRows: [
      { id: 501, enterprise_mentoring_id: 103, mentoring_round: 1, mentoring_time: '2026-03-01', issue_description: '旧记录', next_step_suggestion: null, organizer_opinion: null, department_opinion: null },
      { id: 502, enterprise_mentoring_id: 103, mentoring_round: 1, mentoring_time: '2026-03-05', issue_description: '并列较早ID', next_step_suggestion: null, organizer_opinion: null, department_opinion: null },
      { id: 503, enterprise_mentoring_id: 103, mentoring_round: 1, mentoring_time: '2026-03-05', issue_description: '并列较大ID胜出', next_step_suggestion: null, organizer_opinion: null, department_opinion: null },
      { id: 999, enterprise_mentoring_id: 8888, mentoring_round: 2, mentoring_time: '2026-03-06', issue_description: '孤儿记录', next_step_suggestion: null, organizer_opinion: null, department_opinion: null },
    ],
    cultivationInfoRows: [
      { id: 1, credit_code: '91330200MA20000101' },
      { id: 2, credit_code: '91330200MA20000101' },
      { id: 3, credit_code: '91330200MA20000101' },
      { id: 4, credit_code: '91330200MA20000202' },
    ],
  }
}

describe('legacy baseline SQL contract and snapshot reproducibility', () => {
  it('parses active and commented headers in original order and detects missing outermost ORDER BY', () => {
    const contract = parseLegacyExportSql(SAMPLE_SQL, 2026)
    expect(contract.activeHeaders).toEqual([
      '区县',
      '企业名称',
      '统一社会信用代码',
      '辅导时间（第一轮）',
      '存在问题（第一轮）',
    ])
    expect(contract.commentedColumns.map(c => c.headerAlias)).toEqual(['培育批次', '小巨人备注'])
    expect(contract.hasOutermostOrderBy).toBe(false)
    expect(contract.windowYears).toEqual([2023, 2024, 2025, 2026, 2027])
  })

  it('produces identical digests across repeated runs even when input row order is shuffled', () => {
    const contract = parseLegacyExportSql(SAMPLE_SQL, 2026)
    const snapA = makeSyntheticSnapshot()
    const snapB: FrozenLegacySnapshot = {
      ...snapA,
      summaryRows: [...snapA.summaryRows].reverse(),
      mentoringRows: [...snapA.mentoringRows].reverse(),
      mentoringDetailAiRows: [...snapA.mentoringDetailAiRows].reverse(),
      cultivationInfoRows: [...snapA.cultivationInfoRows].reverse(),
    }

    const reportA = buildBaselineSummary(snapA, contract)
    const reportB = buildBaselineSummary(snapB, contract)

    expect(reportA.snapshotId).toBe(reportB.snapshotId)
    expect(reportA.digests).toEqual(reportB.digests)
    expect(reportA.counts).toEqual({
      summaryRows: 3,
      distinctSummaryIds: 3,
      distinctCreditCodes: 2,
      blankCreditCodeRows: 1,
      duplicateCreditCodeGroups: 0,
      duplicateCreditCodeExtraRows: 0,
      eciRows: 4,
      eciDistinctCreditCodes: 2,
      eciBlankCreditCodeRows: 0,
      joinedRows: 5,
      eciExpansionRows: 2,
      mentoringRows: 3,
      mentoringDetailAiRows: 4,
      mentoringDetailOrphanRows: 1,
      cluePoolRows: null,
    })
    expect(reportA.distributions.eciMatchesPerSummaryRow).toEqual({ '0': 1, '1': 1, '3': 1 })
    expect(reportA.distributions.eciExpansionFormulaCheck).toEqual({
      computedFromHistogram: 2,
      computedFromRowDiff: 2,
      consistent: true,
    })

    const onePerRow = evaluateLegacyExportRows(snapA, contract, { includeEciExpansion: false })
    const enterprise1 = onePerRow.find(r => r.ezsId === 10)
    expect(enterprise1?.cells['存在问题（第一轮）']).toBe('并列较大ID胜出')
  })

  it('changes snapshotId when ANY non-exported source column or secondary table cell mutates', () => {
    const contract = parseLegacyExportSql(SAMPLE_SQL, 2026)
    const snapA = makeSyntheticSnapshot()
    const snapB = structuredClone(snapA)
    // investment_project is NOT in SAMPLE_SQL active headers, yet it is part of the frozen source table
    snapB.summaryRows[0]!.investment_project = '432.10'

    const reportA = buildBaselineSummary(snapA, contract)
    const reportB = buildBaselineSummary(snapB, contract)
    expect(reportB.snapshotId).not.toBe(reportA.snapshotId)

    const snapC = structuredClone(snapA)
    snapC.cultivationInfoRows[0]!.xiaojuren_remark = 'updated remark'
    const reportC = buildBaselineSummary(snapC, contract)
    expect(reportC.snapshotId).not.toBe(reportA.snapshotId)

    const revMatch = compareSnapshotsForRevisionMatch(snapA, snapA)
    expect(revMatch.consistent).toBe(true)
    expect(revMatch.schemaDiff.digestMatch).toBe(true)
    expect(revMatch.schemaDiff.changedColumnCount).toBe(0)
    const revDrift = compareSnapshotsForRevisionMatch(snapA, snapB)
    expect(revDrift.consistent).toBe(false)
    expect(revDrift.tableDiffs.enterprise_zjtx_summary?.changedRows).toBe(1)

    // Schema-only mutation (e.g. county isNullable YES -> NO) MUST fail revision verification (#943)
    const snapSchemaDrift = structuredClone(snapA)
    snapSchemaDrift.schemaColumns[1]!.isNullable = 'NO'
    const revSchemaDrift = compareSnapshotsForRevisionMatch(snapA, snapSchemaDrift)
    expect(revSchemaDrift.consistent).toBe(false)
    expect(revSchemaDrift.schemaDiff.digestMatch).toBe(false)
    expect(revSchemaDrift.schemaDiff.changedColumnCount).toBe(1)
    expect(revSchemaDrift.schemaDiff.changedColumns).toEqual([
      {
        tableName: 'enterprise_zjtx_summary',
        columnName: 'county',
        kind: 'changed',
        changedFields: ['isNullable'],
      },
    ])

    // Reordering schemaColumns without semantic change must remain consistent
    const snapSchemaReordered = structuredClone(snapA)
    snapSchemaReordered.schemaColumns.reverse()
    const revSchemaReordered = compareSnapshotsForRevisionMatch(snapA, snapSchemaReordered)
    expect(revSchemaReordered.consistent).toBe(true)
    expect(revSchemaReordered.schemaDiff.digestMatch).toBe(true)

    // Evaluating an SQL contract with an arbitrary expression must fail explicitly rather than fabricating nulls
    const exprContract = parseLegacyExportSql('SELECT 1 AS `复核列`, ezs.county AS `区县` FROM enterprise_zjtx_summary AS ezs')
    expect(() => evaluateLegacyExportRows(snapA, exprContract, { includeEciExpansion: false })).toThrow(/Unsupported SQL expression/)
  })

  it('executes real SQL reference queries with keyset pagination and preserves top-level WHERE clauses', async () => {
    const executedSqls: string[] = []
    const fakeClient = {
      async query(sql: string) {
        executedSqls.push(sql)
        if (sql.includes('WHERE 1=0')) {
          return {
            columns: ['__ref_ezs_id', '__ref_eci_id', '区县', '统一社会信用代码'],
            columnTypes: ['int', 'int', 'text', 'varchar'],
            rows: [],
            truncated: false,
            hasMore: false,
          }
        }
        return {
          columns: ['__ref_ezs_id', '__ref_eci_id', '区县', '统一社会信用代码'],
          columnTypes: ['int', 'int', 'text', 'varchar'],
          rows: [
            [10, 1, '海曙区', '91330200MA20000101'],
            [10, 2, '海曙区', '91330200MA20000101'],
          ],
          truncated: false,
          hasMore: false,
        }
      },
    } as unknown as DbxReadOnlyClient

    const normalRef = await executeLegacySqlReferenceFromDbx(fakeClient, SAMPLE_SQL)
    expect(normalRef.headers).toEqual(['区县', '统一社会信用代码'])
    expect(normalRef.rows).toHaveLength(2)
    expect(normalRef.rows.map(r => r.rowId)).toEqual(['10:1', '10:2'])

    const whereFalseRef = await executeLegacySqlReferenceFromDbx(fakeClient, `${SAMPLE_SQL}\nWHERE 1=0`)
    expect(whereFalseRef.rows).toHaveLength(0)
    expect(executedSqls[1]).toContain('SELECT * FROM (')
    expect(executedSqls[1]).toContain('WHERE 1=0')
  })

  it('enforces read-only SQL and off-Git output path guards', () => {
    expect(() => assertReadOnlySql('SELECT 1')).not.toThrow()
    expect(() => assertReadOnlySql('DELETE FROM enterprise_zjtx_summary')).toThrow()
    expect(() => assertReadOnlySql('SELECT 1; DROP TABLE x')).toThrow()
    expect(() => assertReadOnlySql('SELECT * FROM t FOR UPDATE')).toThrow()

    expect(() => assertOffGitOutputPath('/repo/out/raw.json', '/repo')).toThrow()
    expect(() => assertOffGitOutputPath('/tmp/artifacts/raw.json', '/repo')).not.toThrow()
  })

  it('rejects ..reports prefix, symlinks into a git worktree, and other git worktrees', () => {
    const tempBase = mkdtempSync(join(tmpdir(), 'legacy-guard-test-'))
    try {
      const repoDir = join(tempBase, 'repo')
      const otherWorktree = join(tempBase, 'other-worktree')
      const safeOutDir = join(tempBase, 'safe-out')
      mkdirSync(join(repoDir, '.git'), { recursive: true })
      mkdirSync(otherWorktree, { recursive: true })
      // Linked git worktrees have a .git file pointing to the gitdir
      writeFileSync(join(otherWorktree, '.git'), 'gitdir: /tmp/fake-gitdir\n', 'utf8')
      mkdirSync(safeOutDir, { recursive: true })

      const linkIntoRepo = join(safeOutDir, 'repo-link')
      symlinkSync(repoDir, linkIntoRepo)

      // 1. ..reports inside repo must be rejected
      expect(() => assertOffGitOutputPath(join(repoDir, '..reports', 'raw.json'), repoDir)).toThrow()
      // 2. symlink outside repo pointing into repo must be rejected
      expect(() => assertOffGitOutputPath(join(linkIntoRepo, 'raw.json'), repoDir)).toThrow()
      // 3. another git worktree must be rejected even though it is outside repoDir
      expect(() => assertOffGitOutputPath(join(otherWorktree, 'raw.json'), repoDir)).toThrow()
      // 4. genuinely off-git path must succeed
      expect(() => assertOffGitOutputPath(join(safeOutDir, 'ok.json'), repoDir)).not.toThrow()
    } finally {
      rmSync(tempBase, { recursive: true, force: true })
    }
  })

  it('preserves multibyte UTF-8 characters split across stdout buffer chunks in DbxReadOnlyClient', async () => {
    const tempBase = mkdtempSync(join(tmpdir(), 'legacy-dbx-utf8-'))
    try {
      const fakeBin = join(tempBase, 'fake-dbx.mjs')
      // Emit a JSON-RPC response whose Chinese string is intentionally split mid-UTF-8-sequence across writes
      writeFileSync(fakeBin, `#!/usr/bin/env node
import readline from 'node:readline'
const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const req = JSON.parse(line)
  if (req.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05' } }) + '\\n')
    return
  }
  const text = '宁波市专精特新中小企业培育库测试字符串—研发费用（区间）'
  const payload = Buffer.from(JSON.stringify({
    jsonrpc: '2.0',
    id: req.id,
    result: {
      structuredContent: {
        result: {
          columns: ['id', 'enterprise_name'],
          column_types: ['int', 'varchar'],
          rows: [[1, text]],
          truncated: false,
          has_more: false,
        },
      },
    },
  }) + '\\n', 'utf8')
  // Split every 2 bytes to guarantee cutting 3-byte UTF-8 CJK characters across chunks
  let offset = 0
  const pump = () => {
    if (offset >= payload.length) return
    process.stdout.write(payload.subarray(offset, offset + 2))
    offset += 2
    setImmediate(pump)
  }
  pump()
})
`, { mode: 0o755 })

      const client = new DbxReadOnlyClient({ binPath: fakeBin, connectionName: 'local', database: 'nb_zjtx' })
      try {
        const rows = await client.queryObjects<{ id: number, enterprise_name: string }>('SELECT 1')
        expect(rows).toEqual([{ id: 1, enterprise_name: '宁波市专精特新中小企业培育库测试字符串—研发费用（区间）' }])
        expect(rows[0]!.enterprise_name).not.toContain('\uFFFD')
      } finally {
        await client.close()
      }
    } finally {
      rmSync(tempBase, { recursive: true, force: true })
    }
  })
})
