import { normalizeEnterpriseName } from '../../layers/core/lib/enterprise-name.ts'
import { normalizeReviewedUscc, usccFormatVerdict, type UsccFormatVerdict } from '../../layers/core/lib/enterprise-uscc.ts'
import { stableJsonHash } from './privacy-guard.ts'

export interface CoreEnterpriseRecord {
  id: number
  usccNorm: string | null
  name: string
  nameNorm?: string
}

export interface CoreEnterpriseAliasRecord {
  id: number
  enterpriseId: number
  name: string
  nameNorm?: string
  verificationStatus: 'confirmed' | 'pending' | 'withdrawn'
}

export interface CoreEnterpriseMergeRecord {
  fromEnterpriseId: number
  intoEnterpriseId: number
}

export interface LeadListVersionRef {
  id: number
  series: string
  channelCode: string
  listTypeCode: string
  acquiredOn: string
}

export interface LeadListSourceRef {
  id: number
  versionId: number
  fileId: number
  sourceLabel: string | null
}

export interface LeadListRowRef {
  id: number
  versionId: number
  sourceId: number
  rowNumber: number
  name: string
  uscc: string | null
  enterpriseId: number | null
}

export interface LegacySourceIdentityRow {
  sourceTable: 'enterprise_zjtx_summary' | 'enterprise_mentoring' | 'enterprise_cultivation_info' | 'enterprise_clue_pool'
  sourcePk: number
  rawCreditCode: string | null
  rawEnterpriseName: string | null
  clueSource1?: string | null
  clueSource2?: string | null
}

export interface TableGranularityRule {
  legacyTable: string
  primaryKey: string
  enterpriseKeyColumn: string
  cardinalityToEnterprise: '1:1' | 'N:1'
  notes: string
}

export const LEGACY_TABLE_GRANULARITY_CONTRACT: readonly TableGranularityRule[] = [
  {
    legacyTable: 'enterprise_zjtx_summary',
    primaryKey: 'id',
    enterpriseKeyColumn: 'credit_code',
    cardinalityToEnterprise: '1:1',
    notes: 'Nominal 1:1 enterprise summary; blank/invalid/duplicate credit_code rows remain countable in pending_review and are never dropped or auto-merged by name.',
  },
  {
    legacyTable: 'enterprise_mentoring',
    primaryKey: 'id',
    enterpriseKeyColumn: 'social_credit_code',
    cardinalityToEnterprise: 'N:1',
    notes: 'Multiple declaration records per enterprise across declare_year; export selects latest by (declare_year DESC, id DESC).',
  },
  {
    legacyTable: 'enterprise_mentoring_detail_ai',
    primaryKey: 'id',
    enterpriseKeyColumn: 'enterprise_mentoring_id -> enterprise_mentoring.social_credit_code',
    cardinalityToEnterprise: 'N:1',
    notes: 'Multiple mentoring rounds/records per declaration; export selects latest per round (1..3) by (mentoring_time DESC, id DESC); orphan rows stay in pending_review.',
  },
  {
    legacyTable: 'enterprise_cultivation_info',
    primaryKey: 'id',
    enterpriseKeyColumn: 'credit_code',
    cardinalityToEnterprise: 'N:1',
    notes: 'One enterprise can hold multiple cultivation records across libraries; joining directly without aggregation expands enterprise rows.',
  },
  {
    legacyTable: 'enterprise_clue_pool',
    primaryKey: 'id',
    enterpriseKeyColumn: 'credit_code',
    cardinalityToEnterprise: 'N:1',
    notes: 'One enterprise can appear in multiple lead lists; read-only reference only, must not assume 100% coverage of ezs rows.',
  },
] as const

export type IdentityMatchStatus = 'linked' | 'pending_review'

export type IdentityMatchReason =
  | 'matched_uscc_unique'
  | 'missing_uscc'
  | 'invalid_uscc_format'
  | 'unmatched_in_core'
  | 'same_name_different_enterprise'
  | 'multiple_candidates'
  | 'duplicate_source_uscc'

export type LeadSourceMatchStatus =
  | 'matched_single_source'
  | 'matched_multiple_sources'
  | 'legacy_exists_pool_missing'
  | 'no_legacy_clue_and_no_pool'

export interface MatchedLeadSourceRef {
  rowId: number
  versionId: number
  sourceId: number
  rowNumber: number
  series: string | null
  channelCode: string | null
  fileId: number | null
  sourceLabel: string | null
}

export interface IdentityReconcileRowResult {
  sourceTable: LegacySourceIdentityRow['sourceTable']
  sourcePk: number
  status: IdentityMatchStatus
  reason: IdentityMatchReason
  usccVerdict: UsccFormatVerdict | 'missing'
  canonicalEnterpriseId: number | null
  candidateEnterpriseIds: number[]
  leadSourceStatus: LeadSourceMatchStatus
  leadSources: MatchedLeadSourceRef[]
  legacyClueSourceDeclared: boolean
}

export interface EnterpriseGrainProjection {
  canonicalEnterpriseId: number
  sourcePks: number[]
  leadSourceCount: number
  distinctVersionIds: number[]
  distinctSourceIds: number[]
}

export interface IdentityReconcileSummary {
  totalSourceRows: number
  linkedCount: number
  pendingReviewCount: number
  accountedForExact: boolean
  distinctLinkedEnterprises: number
  multiSourceEnterpriseCount: number
  sameNameDifferentEnterpriseCount: number
  reasonCounts: Record<IdentityMatchReason, number>
  leadSourceStatusCounts: Record<LeadSourceMatchStatus, number>
  resultDigest: string
}

export interface IdentityReconcileOutput {
  granularityContract: readonly TableGranularityRule[]
  linkedRows: IdentityReconcileRowResult[]
  pendingReviewRows: IdentityReconcileRowResult[]
  enterpriseGrain: EnterpriseGrainProjection[]
  summary: IdentityReconcileSummary
}

export interface IdentityReconcileInput {
  sourceRows: readonly LegacySourceIdentityRow[]
  coreEnterprises: readonly CoreEnterpriseRecord[]
  coreAliases?: readonly CoreEnterpriseAliasRecord[]
  coreMerges?: readonly CoreEnterpriseMergeRecord[]
  leadListVersions?: readonly LeadListVersionRef[]
  leadListSources?: readonly LeadListSourceRef[]
  leadListRows?: readonly LeadListRowRef[]
}

function resolveCanonicalEnterpriseId(id: number, mergeMap: Map<number, number>): number {
  let current = id
  const visited = new Set<number>()
  while (mergeMap.has(current) && !visited.has(current)) {
    visited.add(current)
    current = mergeMap.get(current)!
  }
  return current
}

export function reconcileLegacyIdentityAndLeadLists(input: IdentityReconcileInput): IdentityReconcileOutput {
  const mergeMap = new Map<number, number>()
  for (const m of input.coreMerges ?? []) {
    mergeMap.set(m.fromEnterpriseId, m.intoEnterpriseId)
  }

  // Index core enterprises by normalized USCC and normalized name
  const coreByUscc = new Map<string, Set<number>>()
  const coreByName = new Map<string, Set<number>>()
  const canonicalUsccById = new Map<number, string | null>()

  for (const ent of input.coreEnterprises) {
    const canonicalId = resolveCanonicalEnterpriseId(ent.id, mergeMap)
    const uscc = ent.usccNorm ? normalizeReviewedUscc(ent.usccNorm) : null
    if (uscc) {
      const set = coreByUscc.get(uscc) ?? new Set<number>()
      set.add(canonicalId)
      coreByUscc.set(uscc, set)
      if (!canonicalUsccById.has(canonicalId)) canonicalUsccById.set(canonicalId, uscc)
    } else if (!canonicalUsccById.has(canonicalId)) {
      canonicalUsccById.set(canonicalId, null)
    }

    const nameNorm = ent.nameNorm ? ent.nameNorm : normalizeEnterpriseName(ent.name)
    if (nameNorm) {
      const set = coreByName.get(nameNorm) ?? new Set<number>()
      set.add(canonicalId)
      coreByName.set(nameNorm, set)
    }
  }

  for (const alias of input.coreAliases ?? []) {
    if (alias.verificationStatus !== 'confirmed') continue
    const canonicalId = resolveCanonicalEnterpriseId(alias.enterpriseId, mergeMap)
    const nameNorm = alias.nameNorm ? alias.nameNorm : normalizeEnterpriseName(alias.name)
    if (!nameNorm) continue
    const set = coreByName.get(nameNorm) ?? new Set<number>()
    set.add(canonicalId)
    coreByName.set(nameNorm, set)
  }

  // Index lead-list versions, sources, and rows (by enterpriseId and by USCC)
  const versionMap = new Map((input.leadListVersions ?? []).map(v => [v.id, v]))
  const sourceMap = new Map((input.leadListSources ?? []).map(s => [s.id, s]))

  const leadRowsByEnterprise = new Map<number, MatchedLeadSourceRef[]>()
  const leadRowsByUscc = new Map<string, MatchedLeadSourceRef[]>()

  for (const row of input.leadListRows ?? []) {
    const version = versionMap.get(row.versionId)
    const src = sourceMap.get(row.sourceId)
    const ref: MatchedLeadSourceRef = {
      rowId: row.id,
      versionId: row.versionId,
      sourceId: row.sourceId,
      rowNumber: row.rowNumber,
      series: version?.series ?? null,
      channelCode: version?.channelCode ?? null,
      fileId: src?.fileId ?? null,
      sourceLabel: src?.sourceLabel ?? null,
    }
    if (row.enterpriseId != null) {
      const cid = resolveCanonicalEnterpriseId(row.enterpriseId, mergeMap)
      const list = leadRowsByEnterprise.get(cid) ?? []
      list.push(ref)
      leadRowsByEnterprise.set(cid, list)
    }
    const rowUscc = row.uscc ? normalizeReviewedUscc(row.uscc) : null
    if (rowUscc) {
      const list = leadRowsByUscc.get(rowUscc) ?? []
      list.push(ref)
      leadRowsByUscc.set(rowUscc, list)
    }
  }

  // Detect duplicate USCCs and same-name-different-USCC groups within the source batch itself
  const sourceUsccCount = new Map<string, number>()
  const sourceNameToUsccs = new Map<string, Set<string>>()
  const sourceNameCount = new Map<string, number>()

  for (const row of input.sourceRows) {
    const uscc = row.rawCreditCode ? normalizeReviewedUscc(row.rawCreditCode) : null
    const nameNorm = normalizeEnterpriseName(row.rawEnterpriseName)
    if (uscc) sourceUsccCount.set(uscc, (sourceUsccCount.get(uscc) ?? 0) + 1)
    if (nameNorm) {
      sourceNameCount.set(nameNorm, (sourceNameCount.get(nameNorm) ?? 0) + 1)
      if (uscc) {
        const set = sourceNameToUsccs.get(nameNorm) ?? new Set<string>()
        set.add(uscc)
        sourceNameToUsccs.set(nameNorm, set)
      }
    }
  }

  const linkedRows: IdentityReconcileRowResult[] = []
  const pendingReviewRows: IdentityReconcileRowResult[] = []
  const enterpriseMap = new Map<number, { sourcePks: Set<number>, leadRowIds: Set<number>, versionIds: Set<number>, sourceIds: Set<number> }>()

  const sortedSources = [...input.sourceRows].sort((a, b) =>
    a.sourceTable.localeCompare(b.sourceTable, 'en') || a.sourcePk - b.sourcePk,
  )

  for (const row of sortedSources) {
    const uscc = row.rawCreditCode ? normalizeReviewedUscc(row.rawCreditCode) : null
    const nameNorm = normalizeEnterpriseName(row.rawEnterpriseName)
    const legacyClueSourceDeclared = Boolean(
      (row.clueSource1 && String(row.clueSource1).trim().length > 0)
      || (row.clueSource2 && String(row.clueSource2).trim().length > 0),
    )

    let status: IdentityMatchStatus = 'pending_review'
    let reason: IdentityMatchReason = 'missing_uscc'
    let usccVerdict: UsccFormatVerdict | 'missing' = 'missing'
    let canonicalEnterpriseId: number | null = null
    let candidateEnterpriseIds: number[] = []

    if (!uscc) {
      usccVerdict = 'missing'
      const nameCandidates = [...(coreByName.get(nameNorm) ?? [])].sort((a, b) => a - b)
      candidateEnterpriseIds = nameCandidates
      // Never auto-merge missing USCC rows by name!
      if (nameCandidates.length > 1) {
        reason = 'multiple_candidates'
      } else if (nameCandidates.length === 1 || (nameNorm && (sourceNameCount.get(nameNorm) ?? 0) > 1)) {
        // Same name as an existing enterprise or another source row without USCC -> cannot merge
        reason = nameCandidates.length === 1 && canonicalUsccById.get(nameCandidates[0]!)
          ? 'same_name_different_enterprise'
          : 'missing_uscc'
      } else {
        reason = 'missing_uscc'
      }
    } else {
      usccVerdict = usccFormatVerdict(uscc)
      if (usccVerdict !== 'ok') {
        reason = 'invalid_uscc_format'
        candidateEnterpriseIds = [...(coreByName.get(nameNorm) ?? [])].sort((a, b) => a - b)
      } else if (row.sourceTable === 'enterprise_zjtx_summary' && (sourceUsccCount.get(uscc) ?? 0) > 1) {
        reason = 'duplicate_source_uscc'
        candidateEnterpriseIds = [...(coreByUscc.get(uscc) ?? [])].sort((a, b) => a - b)
      } else {
        const usccCandidates = [...(coreByUscc.get(uscc) ?? [])].sort((a, b) => a - b)
        const nameCandidates = [...(coreByName.get(nameNorm) ?? [])].sort((a, b) => a - b)
        if (usccCandidates.length === 1) {
          status = 'linked'
          reason = 'matched_uscc_unique'
          canonicalEnterpriseId = usccCandidates[0]!
          candidateEnterpriseIds = usccCandidates
        } else if (usccCandidates.length > 1) {
          reason = 'multiple_candidates'
          candidateEnterpriseIds = usccCandidates
        } else {
          // Valid USCC not found in core.enterprise
          // Check if name hits existing core enterprise(s) with different USCC -> same_name_different_enterprise
          const conflictingNameHits = nameCandidates.filter((cid) => {
            const existingUscc = canonicalUsccById.get(cid)
            return existingUscc != null && existingUscc !== uscc
          })
          if (conflictingNameHits.length > 0) {
            reason = 'same_name_different_enterprise'
            candidateEnterpriseIds = conflictingNameHits
          } else if (nameCandidates.length > 1) {
            reason = 'multiple_candidates'
            candidateEnterpriseIds = nameCandidates
          } else {
            reason = 'unmatched_in_core'
            candidateEnterpriseIds = nameCandidates
          }
        }
      }
    }

    // Collect matched lead-list sources (deduplicated by rowId; never expands enterprise rows)
    const leadMap = new Map<number, MatchedLeadSourceRef>()
    if (canonicalEnterpriseId != null) {
      for (const ref of leadRowsByEnterprise.get(canonicalEnterpriseId) ?? []) {
        leadMap.set(ref.rowId, ref)
      }
    }
    if (uscc && usccVerdict === 'ok') {
      for (const ref of leadRowsByUscc.get(uscc) ?? []) {
        leadMap.set(ref.rowId, ref)
      }
    }
    const leadSources = [...leadMap.values()].sort((a, b) =>
      a.versionId - b.versionId || a.sourceId - b.sourceId || a.rowNumber - b.rowNumber || a.rowId - b.rowId,
    )

    let leadSourceStatus: LeadSourceMatchStatus
    if (leadSources.length === 1) {
      leadSourceStatus = 'matched_single_source'
    } else if (leadSources.length > 1) {
      leadSourceStatus = 'matched_multiple_sources'
    } else if (legacyClueSourceDeclared) {
      leadSourceStatus = 'legacy_exists_pool_missing'
    } else {
      leadSourceStatus = 'no_legacy_clue_and_no_pool'
    }

    const resultRow: IdentityReconcileRowResult = {
      sourceTable: row.sourceTable,
      sourcePk: row.sourcePk,
      status,
      reason,
      usccVerdict,
      canonicalEnterpriseId,
      candidateEnterpriseIds,
      leadSourceStatus,
      leadSources,
      legacyClueSourceDeclared,
    }

    if (status === 'linked' && canonicalEnterpriseId != null) {
      linkedRows.push(resultRow)
      let agg = enterpriseMap.get(canonicalEnterpriseId)
      if (!agg) {
        agg = { sourcePks: new Set(), leadRowIds: new Set(), versionIds: new Set(), sourceIds: new Set() }
        enterpriseMap.set(canonicalEnterpriseId, agg)
      }
      agg.sourcePks.add(row.sourcePk)
      for (const ls of leadSources) {
        agg.leadRowIds.add(ls.rowId)
        agg.versionIds.add(ls.versionId)
        agg.sourceIds.add(ls.sourceId)
      }
    } else {
      pendingReviewRows.push(resultRow)
    }
  }

  const enterpriseGrain: EnterpriseGrainProjection[] = [...enterpriseMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([canonicalEnterpriseId, agg]) => ({
      canonicalEnterpriseId,
      sourcePks: [...agg.sourcePks].sort((a, b) => a - b),
      leadSourceCount: agg.leadRowIds.size,
      distinctVersionIds: [...agg.versionIds].sort((a, b) => a - b),
      distinctSourceIds: [...agg.sourceIds].sort((a, b) => a - b),
    }))

  const reasonCounts: Record<IdentityMatchReason, number> = {
    matched_uscc_unique: 0,
    missing_uscc: 0,
    invalid_uscc_format: 0,
    unmatched_in_core: 0,
    same_name_different_enterprise: 0,
    multiple_candidates: 0,
    duplicate_source_uscc: 0,
  }
  const leadSourceStatusCounts: Record<LeadSourceMatchStatus, number> = {
    matched_single_source: 0,
    matched_multiple_sources: 0,
    legacy_exists_pool_missing: 0,
    no_legacy_clue_and_no_pool: 0,
  }

  for (const r of [...linkedRows, ...pendingReviewRows]) {
    reasonCounts[r.reason] += 1
    leadSourceStatusCounts[r.leadSourceStatus] += 1
  }

  const summary: IdentityReconcileSummary = {
    totalSourceRows: input.sourceRows.length,
    linkedCount: linkedRows.length,
    pendingReviewCount: pendingReviewRows.length,
    accountedForExact: linkedRows.length + pendingReviewRows.length === input.sourceRows.length,
    distinctLinkedEnterprises: enterpriseGrain.length,
    multiSourceEnterpriseCount: enterpriseGrain.filter(e => e.leadSourceCount > 1).length,
    sameNameDifferentEnterpriseCount: reasonCounts.same_name_different_enterprise,
    reasonCounts,
    leadSourceStatusCounts,
    resultDigest: stableJsonHash({
      linked: linkedRows.map(r => [r.sourceTable, r.sourcePk, r.canonicalEnterpriseId, r.leadSources.map(l => l.rowId)]),
      pending: pendingReviewRows.map(r => [r.sourceTable, r.sourcePk, r.reason, r.candidateEnterpriseIds]),
    }),
  }

  return {
    granularityContract: LEGACY_TABLE_GRANULARITY_CONTRACT,
    linkedRows,
    pendingReviewRows,
    enterpriseGrain,
    summary,
  }
}
