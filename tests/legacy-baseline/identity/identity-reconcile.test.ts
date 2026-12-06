import { describe, expect, it } from 'vitest'
import { USCC_ALPHABET, USCC_WEIGHTS } from '../../../layers/core/lib/enterprise-uscc.ts'
import {
  LEGACY_TABLE_GRANULARITY_CONTRACT,
  reconcileLegacyIdentityAndLeadLists,
} from '../../../tools/legacy-baseline/identity-reconcile.ts'

/** Generates a valid GB 32100-2015 synthetic USCC for tests (never a real enterprise). */
function makeSyntheticUscc(prefix17: string): string {
  let sum = 0
  for (let i = 0; i < 17; i += 1) {
    sum += USCC_ALPHABET.indexOf(prefix17[i]!) * USCC_WEIGHTS[i]!
  }
  const rem = 31 - (sum % 31)
  return prefix17 + USCC_ALPHABET[rem === 31 ? 0 : rem]
}

describe('legacy identity and lead-list reconciliation rules (#944)', () => {
  const usccA = makeSyntheticUscc('91330200MA0000010')
  const usccB = makeSyntheticUscc('91330200MA0000020')
  const usccC = makeSyntheticUscc('91330200MA0000030')
  const usccD = makeSyntheticUscc('91330200MA0000040')
  const usccDup = makeSyntheticUscc('91330200MA0000050')

  it('covers unique USCC, missing USCC, invalid USCC, same-name-different-enterprise, multiple candidates, unmatched lead pool, and multi-source without row expansion', () => {
    const result = reconcileLegacyIdentityAndLeadLists({
      coreEnterprises: [
        { id: 100, usccNorm: usccA, name: '宁波合成精密制造有限公司' },
        // Merged enterprise 101 -> 100
        { id: 101, usccNorm: usccA, name: '宁波合成精密制造旧称' },
        { id: 200, usccNorm: usccB, name: '宁波合成新材料有限公司' },
        // Two distinct enterprises sharing the same normalized name (e.g. without USCC or historical collision)
        { id: 301, usccNorm: null, name: '宁波合成同名多候选企业' },
        { id: 302, usccNorm: null, name: '宁波合成同名多候选企业' },
        { id: 400, usccNorm: usccDup, name: '宁波合成重复源企业' },
      ],
      coreMerges: [
        { fromEnterpriseId: 101, intoEnterpriseId: 100 },
      ],
      leadListVersions: [
        { id: 1, series: '2026第一批线索', channelCode: 'dept_a', listTypeCode: 'cultivation', acquiredOn: '2026-01-10' },
        { id: 2, series: '2026第二批线索', channelCode: 'dept_b', listTypeCode: 'cultivation', acquiredOn: '2026-02-10' },
      ],
      leadListSources: [
        { id: 11, versionId: 1, fileId: 1001, sourceLabel: '部门A清单.xlsx' },
        { id: 12, versionId: 2, fileId: 1002, sourceLabel: '部门B清单.xlsx' },
      ],
      leadListRows: [
        // Enterprise 100 appears in TWO lead lists -> multi-source, must NOT expand enterprise grain
        { id: 501, versionId: 1, sourceId: 11, rowNumber: 1, name: '宁波合成精密制造有限公司', uscc: usccA, enterpriseId: 100 },
        { id: 502, versionId: 2, sourceId: 12, rowNumber: 4, name: '宁波合成精密制造有限公司', uscc: usccA, enterpriseId: 100 },
      ],
      sourceRows: [
        // 1. Unique USCC + multi-source in lead-lists
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 1, rawCreditCode: usccA, rawEnterpriseName: '宁波合成精密制造有限公司', clueSource1: '处室A', clueSource2: '表A;表B' },
        // 2. Unique USCC + legacy clue exists but missing in lead-list pool
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 2, rawCreditCode: usccB, rawEnterpriseName: '宁波合成新材料有限公司', clueSource1: '处室C', clueSource2: '旧线索表X' },
        // 3. Missing USCC (no core name match) -> missing_uscc
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 3, rawCreditCode: null, rawEnterpriseName: '宁波合成缺码企业' },
        // 4. Same name as core enterprise 200, but different valid USCC -> same_name_different_enterprise (NEVER auto-merge)
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 4, rawCreditCode: usccC, rawEnterpriseName: '宁波合成新材料有限公司' },
        // 5. Missing USCC + multiple core name candidates (301, 302) -> multiple_candidates
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 5, rawCreditCode: '', rawEnterpriseName: '宁波合成同名多候选企业' },
        // 6. Invalid USCC checksum -> invalid_uscc_format
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 6, rawCreditCode: '91330200MA0000010X', rawEnterpriseName: '宁波合成错码企业' },
        // 7. Valid USCC not in core -> unmatched_in_core
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 7, rawCreditCode: usccD, rawEnterpriseName: '宁波合成未建档企业' },
        // 8 & 9. Duplicate USCC inside ezs -> both flagged duplicate_source_uscc
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 8, rawCreditCode: usccDup, rawEnterpriseName: '宁波合成重复源企业' },
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 9, rawCreditCode: usccDup, rawEnterpriseName: '宁波合成重复源企业' },
      ],
    })

    expect(result.granularityContract.length).toBe(LEGACY_TABLE_GRANULARITY_CONTRACT.length)
    expect(result.summary.accountedForExact).toBe(true)
    expect(result.summary.totalSourceRows).toBe(9)
    expect(result.summary.linkedCount).toBe(2)
    expect(result.summary.pendingReviewCount).toBe(7)
    expect(result.summary.distinctLinkedEnterprises).toBe(2)
    expect(result.summary.multiSourceEnterpriseCount).toBe(1)

    // Enterprise 100 has 2 lead sources, but only 1 enterprise grain row!
    const ent100 = result.enterpriseGrain.find(e => e.canonicalEnterpriseId === 100)
    expect(ent100).toEqual({
      canonicalEnterpriseId: 100,
      sourcePks: [1],
      leadSourceCount: 2,
      distinctVersionIds: [1, 2],
      distinctSourceIds: [11, 12],
    })

    // Row 2: linked to 200, legacy clue declared, missing in lead-lists pool
    const row2 = result.linkedRows.find(r => r.sourcePk === 2)
    expect(row2?.canonicalEnterpriseId).toBe(200)
    expect(row2?.leadSourceStatus).toBe('legacy_exists_pool_missing')

    // Pending rows all countable with exact reasons
    const byPk = new Map(result.pendingReviewRows.map(r => [r.sourcePk, r]))
    expect(byPk.get(3)?.reason).toBe('missing_uscc')
    expect(byPk.get(4)?.reason).toBe('same_name_different_enterprise')
    expect(byPk.get(4)?.candidateEnterpriseIds).toEqual([200])
    expect(byPk.get(5)?.reason).toBe('multiple_candidates')
    expect(byPk.get(5)?.candidateEnterpriseIds).toEqual([301, 302])
    expect(byPk.get(6)?.reason).toBe('invalid_uscc_format')
    expect(byPk.get(7)?.reason).toBe('unmatched_in_core')
    expect(byPk.get(8)?.reason).toBe('duplicate_source_uscc')
    expect(byPk.get(9)?.reason).toBe('duplicate_source_uscc')
  })

  it('rejects lead-list rows with mismatched enterpriseId or source.versionId and distinguishes missing vs empty references', () => {
    // 1. Astra counterexample: merge 2 -> 3, source.versionId=12 != row.versionId=11, row.enterpriseId=999 != 3
    const ownershipResult = reconcileLegacyIdentityAndLeadLists({
      sourceRows: [
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 1, rawCreditCode: usccA, rawEnterpriseName: 'B', clueSource1: 'synthetic' },
      ],
      coreEnterprises: [
        { id: 2, name: 'B', usccNorm: usccA },
        { id: 3, name: 'C', usccNorm: null },
      ],
      coreMerges: [
        { fromEnterpriseId: 2, intoEnterpriseId: 3 },
      ],
      leadListVersions: [
        { id: 11, series: 's', channelCode: 'c', listTypeCode: 't', acquiredOn: '2026-01-01' },
      ],
      leadListSources: [
        { id: 10, versionId: 12, fileId: 13, sourceLabel: 'wrong-version.xlsx' },
      ],
      leadListRows: [
        { id: 14, versionId: 11, sourceId: 10, enterpriseId: 999, uscc: usccA, name: 'B', rowNumber: 1 },
      ],
    })

    const linkedRow = ownershipResult.linkedRows[0]!
    expect(linkedRow.canonicalEnterpriseId).toBe(3)
    expect(linkedRow.leadSources).toEqual([])
    expect(linkedRow.leadSourceStatus).toBe('lead_list_integrity_conflict')
    expect(linkedRow.leadSourceIntegrityIssues.length).toBeGreaterThan(0)
    expect(ownershipResult.summary.leadSourceIntegrityIssueCount).toBeGreaterThan(0)

    // 2. Missing core & lead-list references must NOT be reported as unmatched_in_core or legacy_exists_pool_missing
    const missingRefResult = reconcileLegacyIdentityAndLeadLists({
      sourceRows: [
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 1, rawCreditCode: usccA, rawEnterpriseName: 'B', clueSource1: '处室A' },
      ],
    })
    expect(missingRefResult.summary.referenceAvailability).toEqual({
      coreReferenceStatus: 'not_provided',
      leadListReferenceStatus: 'not_provided',
      legacyCluePoolStatus: 'not_provided',
    })
    expect(missingRefResult.pendingReviewRows[0]?.reason).toBe('core_reference_missing')
    expect(missingRefResult.pendingReviewRows[0]?.leadSourceStatus).toBe('lead_list_reference_missing')

    // 3. Provided core + verified-empty lead-list reference (like dbx_preview) + provided legacy clue pool
    const emptyLeadListResult = reconcileLegacyIdentityAndLeadLists({
      sourceRows: [
        { sourceTable: 'enterprise_zjtx_summary', sourcePk: 1, rawCreditCode: usccA, rawEnterpriseName: 'B', clueSource1: '处室A' },
      ],
      coreEnterprises: [
        { id: 100, name: 'B', usccNorm: usccA },
      ],
      leadListVersions: [],
      leadListSources: [],
      leadListRows: [],
      legacyCluePoolRows: [
        { id: 1, creditCode: usccA, enterpriseName: 'B', clueSource1: '处室A', clueSource2: '线索表' },
      ],
    })
    expect(emptyLeadListResult.summary.referenceAvailability).toEqual({
      coreReferenceStatus: 'provided',
      leadListReferenceStatus: 'empty',
      legacyCluePoolStatus: 'provided',
    })
    expect(emptyLeadListResult.linkedRows[0]?.leadSourceStatus).toBe('lead_list_reference_empty')
    expect(emptyLeadListResult.linkedRows[0]?.inLegacyCluePool).toBe(true)
    expect(emptyLeadListResult.summary.legacyCluePoolCoverage).toEqual({
      provided: true,
      poolRowCount: 1,
      matchedSummaryRows: 1,
      unmatchedSummaryRows: 0,
    })
  })
})
