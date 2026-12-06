import { normalizeReviewedUscc } from '../../layers/core/lib/enterprise-uscc.ts'
import type { DbxReadOnlyClient } from './dbx-client.ts'
import { sha256Hex, stableJsonHash } from './privacy-guard.ts'
import type { LegacySqlContract } from './sql-contract.ts'

export interface TableColumnMeta {
  tableName: string
  ordinalPosition: number
  columnName: string
  columnType: string
  isNullable: string
  columnDefault: string | null
  columnComment: string
}

export interface LegacySummaryRow {
  id: number
  credit_code: string | null
  enterprise_name: string | null
  [key: string]: unknown
}

export interface LegacyMentoringRow {
  id: number
  social_credit_code: string | null
  declare_year: number | string | null
  [key: string]: unknown
}

export interface LegacyMentoringDetailAiRow {
  id: number
  enterprise_mentoring_id: number | string | null
  mentoring_round: number | string | null
  mentoring_time: string | null
  issue_description: string | null
  next_step_suggestion: string | null
  organizer_opinion: string | null
  department_opinion: string | null
  [key: string]: unknown
}

export interface LegacyCultivationInfoRow {
  id: number
  credit_code: string | null
  little_giant_batch?: string | null
  xiaojuren_remark?: string | null
  [key: string]: unknown
}

export interface FrozenLegacySnapshot {
  metadata: {
    connectionName: string
    database: string
    capturedAt: string
    statisticalYear: number
  }
  schemaColumns: TableColumnMeta[]
  summaryRows: LegacySummaryRow[]
  mentoringRows: LegacyMentoringRow[]
  mentoringDetailAiRows: LegacyMentoringDetailAiRow[]
  cultivationInfoRows: LegacyCultivationInfoRow[]
}

export interface LegacyExportRow {
  ezsId: number
  eciId: number | null
  normalizedCreditCode: string | null
  cells: Record<string, unknown>
}

export interface BaselineSummaryReport {
  snapshotId: string
  connectionName: string
  database: string
  statisticalYear: number
  windowYears: readonly number[]
  schemaDigest: string
  sqlContract: {
    sqlSha256: string
    activeHeaderCount: number
    commentedHeaderCount: number
    activeHeaders: string[]
    hasOutermostOrderBy: boolean
    explicitRawJoinedSortKey: readonly string[]
    explicitCanonicalEnterpriseSortKey: readonly string[]
  }
  counts: {
    summaryRows: number
    distinctSummaryIds: number
    distinctCreditCodes: number
    blankCreditCodeRows: number
    duplicateCreditCodeGroups: number
    duplicateCreditCodeExtraRows: number
    eciRows: number
    eciDistinctCreditCodes: number
    eciBlankCreditCodeRows: number
    joinedRows: number
    eciExpansionRows: number
    mentoringRows: number
    mentoringDetailAiRows: number
    mentoringDetailOrphanRows: number
  }
  distributions: {
    ezsCreditCodeMultiplicity: Record<string, number>
    eciMatchesPerSummaryRow: Record<string, number>
    eciExpansionFormulaCheck: {
      computedFromHistogram: number
      computedFromRowDiff: number
      consistent: boolean
    }
  }
  digests: {
    enterpriseSetSha256: string
    duplicateDistributionSha256: string
    sortedJoinedResultSha256: string
    sortedOnePerEnterpriseSha256: string
  }
}

export function normalizeLegacyCreditCode(raw: unknown): string | null {
  if (raw == null) return null
  const normalized = normalizeReviewedUscc(String(raw))
  return normalized.length > 0 ? normalized : null
}

/**
 * Selects the latest mentoring record per normalized credit code:
 * `declare_year IS NOT NULL ORDER BY declare_year DESC, id DESC LIMIT 1`.
 */
export function selectLatestMentoringByCreditCode(
  mentoringRows: readonly LegacyMentoringRow[],
): Map<string, LegacyMentoringRow> {
  const best = new Map<string, LegacyMentoringRow>()
  for (const row of mentoringRows) {
    const cc = normalizeLegacyCreditCode(row.social_credit_code)
    if (!cc) continue
    if (row.declare_year === null || row.declare_year === undefined || String(row.declare_year).trim() === '') continue
    const year = Number(row.declare_year)
    if (!Number.isFinite(year)) continue
    const id = Number(row.id)
    const prev = best.get(cc)
    if (!prev) {
      best.set(cc, row)
      continue
    }
    const prevYear = Number(prev.declare_year)
    const prevId = Number(prev.id)
    if (year > prevYear || (year === prevYear && id > prevId)) {
      best.set(cc, row)
    }
  }
  return best
}

function compareNullableTimeDesc(a: string | null | undefined, b: string | null | undefined): number {
  const av = a == null || String(a).trim() === '' ? null : String(a).trim()
  const bv = b == null || String(b).trim() === '' ? null : String(b).trim()
  if (av === bv) return 0
  if (av === null) return 1
  if (bv === null) return -1
  return bv.localeCompare(av, 'en')
}

/**
 * Selects the latest mentoring detail AI record per (enterprise_mentoring_id, mentoring_round):
 * `ORDER BY mentoring_time DESC, id DESC LIMIT 1`.
 */
export function selectLatestMentoringRoundDetails(
  detailRows: readonly LegacyMentoringDetailAiRow[],
): Map<string, LegacyMentoringDetailAiRow> {
  const best = new Map<string, LegacyMentoringDetailAiRow>()
  for (const row of detailRows) {
    if (row.enterprise_mentoring_id == null || row.mentoring_round == null) continue
    const emId = Number(row.enterprise_mentoring_id)
    const round = Number(row.mentoring_round)
    if (!Number.isFinite(emId) || !Number.isFinite(round)) continue
    const key = `${emId}:${round}`
    const prev = best.get(key)
    if (!prev) {
      best.set(key, row)
      continue
    }
    const cmp = compareNullableTimeDesc(row.mentoring_time, prev.mentoring_time)
    if (cmp < 0 || (cmp === 0 && Number(row.id) > Number(prev.id))) {
      best.set(key, row)
    }
  }
  return best
}

/**
 * Evaluates the legacy export SQL logic in-memory over a frozen snapshot.
 * Supports both raw joined mode (replicating `LEFT JOIN eci` expansion) and
 * canonical one-enterprise-per-row mode (`includeEciExpansion = false`).
 */
export function evaluateLegacyExportRows(
  snapshot: FrozenLegacySnapshot,
  contract: LegacySqlContract,
  options: { includeEciExpansion: boolean },
): LegacyExportRow[] {
  const latestEm = selectLatestMentoringByCreditCode(snapshot.mentoringRows)
  const latestRounds = selectLatestMentoringRoundDetails(snapshot.mentoringDetailAiRows)

  const eciByCreditCode = new Map<string, LegacyCultivationInfoRow[]>()
  for (const eci of snapshot.cultivationInfoRows) {
    const cc = normalizeLegacyCreditCode(eci.credit_code)
    if (!cc) continue
    const list = eciByCreditCode.get(cc)
    if (list) list.push(eci)
    else eciByCreditCode.set(cc, [eci])
  }
  for (const list of eciByCreditCode.values()) {
    list.sort((a, b) => Number(a.id) - Number(b.id))
  }

  const out: LegacyExportRow[] = []
  const sortedSummary = [...snapshot.summaryRows].sort((a, b) => Number(a.id) - Number(b.id))

  for (const ezs of sortedSummary) {
    const cc = normalizeLegacyCreditCode(ezs.credit_code)
    const em = cc ? latestEm.get(cc) ?? null : null
    const r1 = em ? latestRounds.get(`${Number(em.id)}:1`) ?? null : null
    const r2 = em ? latestRounds.get(`${Number(em.id)}:2`) ?? null : null
    const r3 = em ? latestRounds.get(`${Number(em.id)}:3`) ?? null : null
    const eciMatches = options.includeEciExpansion && cc ? (eciByCreditCode.get(cc) ?? [null]) : [null]

    for (const eci of eciMatches) {
      const cells: Record<string, unknown> = {}
      for (const col of contract.activeColumns) {
        let val: unknown = null
        if (col.tableAlias === 'ezs') val = ezs[col.columnName] ?? null
        else if (col.tableAlias === 'r1') val = r1 ? (r1[col.columnName] ?? null) : null
        else if (col.tableAlias === 'r2') val = r2 ? (r2[col.columnName] ?? null) : null
        else if (col.tableAlias === 'r3') val = r3 ? (r3[col.columnName] ?? null) : null
        else if (col.tableAlias === 'em') val = em ? (em[col.columnName] ?? null) : null
        else if (col.tableAlias === 'eci') val = eci ? (eci[col.columnName] ?? null) : null
        cells[col.headerAlias] = val
      }
      out.push({
        ezsId: Number(ezs.id),
        eciId: eci ? Number(eci.id) : null,
        normalizedCreditCode: cc,
        cells,
      })
    }
  }

  if (options.includeEciExpansion) {
    out.sort((a, b) => a.ezsId - b.ezsId || (a.eciId ?? 0) - (b.eciId ?? 0))
  } else {
    out.sort((a, b) => (a.normalizedCreditCode ?? '').localeCompare(b.normalizedCreditCode ?? '', 'en') || a.ezsId - b.ezsId)
  }
  return out
}

export function buildBaselineSummary(
  snapshot: FrozenLegacySnapshot,
  contract: LegacySqlContract,
): BaselineSummaryReport {
  const schemaDigest = stableJsonHash(
    [...snapshot.schemaColumns].sort((a, b) =>
      a.tableName.localeCompare(b.tableName, 'en') || a.ordinalPosition - b.ordinalPosition,
    ),
  )

  // Summary credit_code multiplicity
  const ezsIdSet = new Set<number>()
  const ccCounts = new Map<string, number>()
  let blankCreditCodeRows = 0
  for (const row of snapshot.summaryRows) {
    ezsIdSet.add(Number(row.id))
    const cc = normalizeLegacyCreditCode(row.credit_code)
    if (!cc) {
      blankCreditCodeRows += 1
      continue
    }
    ccCounts.set(cc, (ccCounts.get(cc) ?? 0) + 1)
  }

  const ezsCreditCodeMultiplicity: Record<string, number> = {}
  let duplicateCreditCodeGroups = 0
  let duplicateCreditCodeExtraRows = 0
  for (const count of ccCounts.values()) {
    const k = String(count)
    ezsCreditCodeMultiplicity[k] = (ezsCreditCodeMultiplicity[k] ?? 0) + 1
    if (count > 1) {
      duplicateCreditCodeGroups += 1
      duplicateCreditCodeExtraRows += count - 1
    }
  }

  // ECI multiplicity & expansion explanation
  const eciCounts = new Map<string, number>()
  let eciBlankCreditCodeRows = 0
  for (const row of snapshot.cultivationInfoRows) {
    const cc = normalizeLegacyCreditCode(row.credit_code)
    if (!cc) {
      eciBlankCreditCodeRows += 1
      continue
    }
    eciCounts.set(cc, (eciCounts.get(cc) ?? 0) + 1)
  }

  const eciMatchesPerSummaryRow: Record<string, number> = {}
  let computedFromHistogram = 0
  for (const row of snapshot.summaryRows) {
    const cc = normalizeLegacyCreditCode(row.credit_code)
    const matchCount = cc ? (eciCounts.get(cc) ?? 0) : 0
    const k = String(matchCount)
    eciMatchesPerSummaryRow[k] = (eciMatchesPerSummaryRow[k] ?? 0) + 1
    if (matchCount > 1) computedFromHistogram += matchCount - 1
  }

  // Mentoring orphan details
  const emIds = new Set(snapshot.mentoringRows.map(r => Number(r.id)))
  let mentoringDetailOrphanRows = 0
  for (const detail of snapshot.mentoringDetailAiRows) {
    if (detail.enterprise_mentoring_id == null || !emIds.has(Number(detail.enterprise_mentoring_id))) {
      mentoringDetailOrphanRows += 1
    }
  }

  const joinedRows = evaluateLegacyExportRows(snapshot, contract, { includeEciExpansion: true })
  const onePerEnterpriseRows = evaluateLegacyExportRows(snapshot, contract, { includeEciExpansion: false })

  const enterpriseKeys = snapshot.summaryRows
    .map((r) => {
      const cc = normalizeLegacyCreditCode(r.credit_code)
      return cc ? `USCC:${cc}` : `BLANK_EZS_ID:${Number(r.id)}`
    })
    .sort((a, b) => a.localeCompare(b, 'en'))
  const uniqueEnterpriseKeys = [...new Set(enterpriseKeys)]

  const enterpriseSetSha256 = sha256Hex(uniqueEnterpriseKeys.join('\n'))
  const duplicateDistributionSha256 = stableJsonHash({
    ezsCreditCodeMultiplicity,
    eciMatchesPerSummaryRow,
  })
  const sortedJoinedResultSha256 = hashExportRows(joinedRows, contract.activeHeaders)
  const sortedOnePerEnterpriseSha256 = hashExportRows(onePerEnterpriseRows, contract.activeHeaders)

  const computedFromRowDiff = joinedRows.length - snapshot.summaryRows.length
  const snapshotId = stableJsonHash({
    connectionName: snapshot.metadata.connectionName,
    database: snapshot.metadata.database,
    schemaDigest,
    sqlSha256: contract.sqlSha256,
    enterpriseSetSha256,
    sortedJoinedResultSha256,
  }).slice(0, 16)

  return {
    snapshotId,
    connectionName: snapshot.metadata.connectionName,
    database: snapshot.metadata.database,
    statisticalYear: contract.statisticalYear,
    windowYears: contract.windowYears,
    schemaDigest,
    sqlContract: {
      sqlSha256: contract.sqlSha256,
      activeHeaderCount: contract.activeColumns.length,
      commentedHeaderCount: contract.commentedColumns.length,
      activeHeaders: contract.activeHeaders,
      hasOutermostOrderBy: contract.hasOutermostOrderBy,
      explicitRawJoinedSortKey: contract.explicitRawJoinedSortKey,
      explicitCanonicalEnterpriseSortKey: contract.explicitCanonicalEnterpriseSortKey,
    },
    counts: {
      summaryRows: snapshot.summaryRows.length,
      distinctSummaryIds: ezsIdSet.size,
      distinctCreditCodes: ccCounts.size,
      blankCreditCodeRows,
      duplicateCreditCodeGroups,
      duplicateCreditCodeExtraRows,
      eciRows: snapshot.cultivationInfoRows.length,
      eciDistinctCreditCodes: eciCounts.size,
      eciBlankCreditCodeRows,
      joinedRows: joinedRows.length,
      eciExpansionRows: computedFromRowDiff,
      mentoringRows: snapshot.mentoringRows.length,
      mentoringDetailAiRows: snapshot.mentoringDetailAiRows.length,
      mentoringDetailOrphanRows,
    },
    distributions: {
      ezsCreditCodeMultiplicity,
      eciMatchesPerSummaryRow,
      eciExpansionFormulaCheck: {
        computedFromHistogram,
        computedFromRowDiff,
        consistent: computedFromHistogram === computedFromRowDiff,
      },
    },
    digests: {
      enterpriseSetSha256,
      duplicateDistributionSha256,
      sortedJoinedResultSha256,
      sortedOnePerEnterpriseSha256,
    },
  }
}

function hashExportRows(rows: readonly LegacyExportRow[], headers: readonly string[]): string {
  const chunks: string[] = []
  for (const row of rows) {
    const tuple = [row.ezsId, row.eciId, ...headers.map(h => row.cells[h] ?? null)]
    chunks.push(JSON.stringify(tuple))
  }
  return sha256Hex(chunks.join('\n'))
}

export async function collectFrozenSnapshotFromDbx(
  client: DbxReadOnlyClient,
  options: { connectionName?: string, database?: string, statisticalYear?: number } = {},
): Promise<FrozenLegacySnapshot> {
  const connectionName = options.connectionName ?? 'local'
  const database = options.database ?? 'nb_zjtx'
  const statisticalYear = options.statisticalYear ?? 2026

  const schemaSql = [
    'SELECT TABLE_NAME, ORDINAL_POSITION, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT',
    'FROM information_schema.columns',
    `WHERE table_schema = '${database}'`,
    `AND table_name IN ('enterprise_zjtx_summary', 'enterprise_mentoring', 'enterprise_mentoring_detail_ai', 'enterprise_cultivation_info')`,
    'ORDER BY TABLE_NAME ASC, ORDINAL_POSITION ASC',
  ].join(' ')

  const rawSchema = await client.queryObjects<Record<string, unknown>>(schemaSql, 1000)
  const schemaColumns: TableColumnMeta[] = rawSchema.map(r => ({
    tableName: String(r.TABLE_NAME ?? ''),
    ordinalPosition: Number(r.ORDINAL_POSITION ?? 0),
    columnName: String(r.COLUMN_NAME ?? ''),
    columnType: String(r.COLUMN_TYPE ?? ''),
    isNullable: String(r.IS_NULLABLE ?? ''),
    columnDefault: r.COLUMN_DEFAULT == null ? null : String(r.COLUMN_DEFAULT),
    columnComment: String(r.COLUMN_COMMENT ?? ''),
  }))

  const [summaryRows, mentoringRows, mentoringDetailAiRows, cultivationInfoRows] = await Promise.all([
    client.readTableById<LegacySummaryRow>('enterprise_zjtx_summary', '*', 1000),
    client.readTableById<LegacyMentoringRow>('enterprise_mentoring', '*', 1000),
    client.readTableById<LegacyMentoringDetailAiRow>('enterprise_mentoring_detail_ai', '*', 1000),
    client.readTableById<LegacyCultivationInfoRow>('enterprise_cultivation_info', '*', 1000),
  ])

  return {
    metadata: {
      connectionName,
      database,
      capturedAt: new Date().toISOString(),
      statisticalYear,
    },
    schemaColumns,
    summaryRows,
    mentoringRows,
    mentoringDetailAiRows,
    cultivationInfoRows,
  }
}
