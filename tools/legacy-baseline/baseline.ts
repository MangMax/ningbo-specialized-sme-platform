import { normalizeReviewedUscc } from '../../layers/core/lib/enterprise-uscc.ts'
import type { DbxReadOnlyClient } from './dbx-client.ts'
import { sha256Hex, stableJsonHash, stableStringify } from './privacy-guard.ts'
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

export interface LegacyCluePoolRow {
  id: number
  enterprise_name: string | null
  credit_code: string | null
  clue_source_1?: string | null
  clue_source_2?: string | null
  [key: string]: unknown
}

export interface SnapshotConsistencySource {
  mode: 'dbx_mcp_keyset_paginated_non_transactional' | 'external_snapshot_file'
  readTables: string[]
  capturedBeforeUtc?: string
  capturedAfterUtc?: string
  notes: string
}

export interface FrozenLegacySnapshot {
  metadata: {
    connectionName: string
    database: string
    capturedAt: string
    statisticalYear: number
    consistencySource?: SnapshotConsistencySource
  }
  schemaColumns: TableColumnMeta[]
  summaryRows: LegacySummaryRow[]
  mentoringRows: LegacyMentoringRow[]
  mentoringDetailAiRows: LegacyMentoringDetailAiRow[]
  cultivationInfoRows: LegacyCultivationInfoRow[]
  cluePoolRows?: LegacyCluePoolRow[]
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
  consistencySource: SnapshotConsistencySource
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
    cluePoolRows: number | null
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
    sourceTableDigests: {
      enterprise_zjtx_summary: string
      enterprise_mentoring: string
      enterprise_mentoring_detail_ai: string
      enterprise_cultivation_info: string
      enterprise_clue_pool: string | null
    }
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
  options: { includeEciExpansion: boolean, sortBy?: 'raw_joined' | 'canonical_key' },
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
        if (col.isExpression) {
          throw new Error(`Unsupported SQL expression in offline export evaluation: ${col.sourceExpr} AS ${col.headerAlias}`)
        }
        let val: unknown = null
        if (col.tableAlias === 'ezs') val = ezs[col.columnName] ?? null
        else if (col.tableAlias === 'r1') val = r1 ? (r1[col.columnName] ?? null) : null
        else if (col.tableAlias === 'r2') val = r2 ? (r2[col.columnName] ?? null) : null
        else if (col.tableAlias === 'r3') val = r3 ? (r3[col.columnName] ?? null) : null
        else if (col.tableAlias === 'em') val = em ? (em[col.columnName] ?? null) : null
        else if (col.tableAlias === 'eci') val = eci ? (eci[col.columnName] ?? null) : null
        else throw new Error(`Unsupported table alias in offline export evaluation: ${col.sourceExpr}`)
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

  const sortMode = options.sortBy ?? (options.includeEciExpansion ? 'raw_joined' : 'canonical_key')
  if (sortMode === 'raw_joined') {
    out.sort((a, b) => a.ezsId - b.ezsId || (a.eciId ?? 0) - (b.eciId ?? 0))
  } else {
    out.sort((a, b) => (a.normalizedCreditCode ?? '').localeCompare(b.normalizedCreditCode ?? '', 'en') || a.ezsId - b.ezsId || (a.eciId ?? 0) - (b.eciId ?? 0))
  }
  return out
}

function hashSchemaColumns(schemaColumns: readonly TableColumnMeta[]): string {
  return stableJsonHash(
    [...schemaColumns].sort((a, b) =>
      a.tableName.localeCompare(b.tableName, 'en')
      || a.ordinalPosition - b.ordinalPosition
      || a.columnName.localeCompare(b.columnName, 'en'),
    ),
  )
}

export function buildBaselineSummary(
  snapshot: FrozenLegacySnapshot,
  contract: LegacySqlContract,
): BaselineSummaryReport {
  const schemaDigest = hashSchemaColumns(snapshot.schemaColumns)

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

  const sourceTableDigests = {
    enterprise_zjtx_summary: hashSourceTableRows(snapshot.summaryRows),
    enterprise_mentoring: hashSourceTableRows(snapshot.mentoringRows),
    enterprise_mentoring_detail_ai: hashSourceTableRows(snapshot.mentoringDetailAiRows),
    enterprise_cultivation_info: hashSourceTableRows(snapshot.cultivationInfoRows),
    enterprise_clue_pool: snapshot.cluePoolRows !== undefined ? hashSourceTableRows(snapshot.cluePoolRows) : null,
  }

  const consistencySource: SnapshotConsistencySource = snapshot.metadata.consistencySource ?? {
    mode: 'external_snapshot_file',
    readTables: [
      'enterprise_zjtx_summary',
      'enterprise_mentoring',
      'enterprise_mentoring_detail_ai',
      'enterprise_cultivation_info',
      ...(snapshot.cluePoolRows !== undefined ? ['enterprise_clue_pool'] : []),
    ],
    notes: 'Loaded from an external frozen snapshot file without live DBX transaction metadata.',
  }

  const computedFromRowDiff = joinedRows.length - snapshot.summaryRows.length
  const snapshotId = stableJsonHash({
    connectionName: snapshot.metadata.connectionName,
    database: snapshot.metadata.database,
    schemaDigest,
    sqlSha256: contract.sqlSha256,
    sourceTableDigests,
    enterpriseSetSha256,
    sortedJoinedResultSha256,
  }).slice(0, 16)

  return {
    snapshotId,
    connectionName: snapshot.metadata.connectionName,
    database: snapshot.metadata.database,
    statisticalYear: contract.statisticalYear,
    windowYears: contract.windowYears,
    consistencySource,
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
      cluePoolRows: snapshot.cluePoolRows !== undefined ? snapshot.cluePoolRows.length : null,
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
      sourceTableDigests,
    },
  }
}

function hashSourceTableRows(rows: readonly Record<string, unknown>[]): string {
  const sorted = [...rows].sort((a, b) => Number(a.id ?? 0) - Number(b.id ?? 0))
  const lines = sorted.map(row => stableStringify(row))
  return sha256Hex(lines.join('\n'))
}

function hashExportRows(rows: readonly LegacyExportRow[], headers: readonly string[]): string {
  const chunks: string[] = []
  for (const row of rows) {
    const tuple = [row.ezsId, row.eciId, ...headers.map(h => row.cells[h] ?? null)]
    chunks.push(JSON.stringify(tuple))
  }
  return sha256Hex(chunks.join('\n'))
}

export interface SnapshotSchemaDiffItem {
  tableName: string
  columnName: string
  kind: 'only_in_a' | 'only_in_b' | 'changed'
  changedFields: string[]
}

export interface SnapshotRevisionComparison {
  consistent: boolean
  schemaDiff: {
    columnCountA: number
    columnCountB: number
    schemaDigestA: string
    schemaDigestB: string
    digestMatch: boolean
    changedColumnCount: number
    changedColumns: SnapshotSchemaDiffItem[]
  }
  tableDiffs: Record<string, {
    rowCountA: number
    rowCountB: number
    changedRows: number
    replacementCharRowsA: number
    replacementCharRowsB: number
    digestMatch: boolean
  }>
}

function compareSchemaColumns(
  colsA: readonly TableColumnMeta[],
  colsB: readonly TableColumnMeta[],
): SnapshotRevisionComparison['schemaDiff'] {
  const schemaDigestA = hashSchemaColumns(colsA)
  const schemaDigestB = hashSchemaColumns(colsB)
  const digestMatch = schemaDigestA === schemaDigestB

  const mapA = new Map(colsA.map(c => [`${c.tableName}.${c.columnName}`, c]))
  const mapB = new Map(colsB.map(c => [`${c.tableName}.${c.columnName}`, c]))
  const allKeys = [...new Set([...mapA.keys(), ...mapB.keys()])].sort((a, b) => a.localeCompare(b, 'en'))

  const changedColumns: SnapshotSchemaDiffItem[] = []
  for (const key of allKeys) {
    const a = mapA.get(key)
    const b = mapB.get(key)
    if (a && !b) {
      changedColumns.push({ tableName: a.tableName, columnName: a.columnName, kind: 'only_in_a', changedFields: [] })
      continue
    }
    if (!a && b) {
      changedColumns.push({ tableName: b.tableName, columnName: b.columnName, kind: 'only_in_b', changedFields: [] })
      continue
    }
    if (a && b) {
      const changedFields: string[] = []
      if (a.ordinalPosition !== b.ordinalPosition) changedFields.push('ordinalPosition')
      if (a.columnType !== b.columnType) changedFields.push('columnType')
      if (a.isNullable !== b.isNullable) changedFields.push('isNullable')
      if (a.columnDefault !== b.columnDefault) changedFields.push('columnDefault')
      if (a.columnComment !== b.columnComment) changedFields.push('columnComment')
      if (changedFields.length > 0) {
        changedColumns.push({ tableName: a.tableName, columnName: a.columnName, kind: 'changed', changedFields })
      }
    }
  }

  return {
    columnCountA: colsA.length,
    columnCountB: colsB.length,
    schemaDigestA,
    schemaDigestB,
    digestMatch,
    changedColumnCount: changedColumns.length,
    changedColumns,
  }
}

export function compareSnapshotsForRevisionMatch(
  snapA: FrozenLegacySnapshot,
  snapB: FrozenLegacySnapshot,
): SnapshotRevisionComparison {
  const schemaDiff = compareSchemaColumns(snapA.schemaColumns, snapB.schemaColumns)

  const tables: Array<{ name: string, rowsA: readonly Record<string, unknown>[], rowsB: readonly Record<string, unknown>[] }> = [
    { name: 'enterprise_zjtx_summary', rowsA: snapA.summaryRows, rowsB: snapB.summaryRows },
    { name: 'enterprise_mentoring', rowsA: snapA.mentoringRows, rowsB: snapB.mentoringRows },
    { name: 'enterprise_mentoring_detail_ai', rowsA: snapA.mentoringDetailAiRows, rowsB: snapB.mentoringDetailAiRows },
    { name: 'enterprise_cultivation_info', rowsA: snapA.cultivationInfoRows, rowsB: snapB.cultivationInfoRows },
  ]
  if (snapA.cluePoolRows !== undefined || snapB.cluePoolRows !== undefined) {
    tables.push({
      name: 'enterprise_clue_pool',
      rowsA: snapA.cluePoolRows ?? [],
      rowsB: snapB.cluePoolRows ?? [],
    })
  }

  const tableDiffs: SnapshotRevisionComparison['tableDiffs'] = {}
  let consistent = schemaDiff.digestMatch && schemaDiff.changedColumnCount === 0

  for (const { name, rowsA, rowsB } of tables) {
    const mapA = new Map(rowsA.map(r => [Number(r.id), stableStringify(r)]))
    const mapB = new Map(rowsB.map(r => [Number(r.id), stableStringify(r)]))
    const allIds = new Set([...mapA.keys(), ...mapB.keys()])
    let changedRows = 0
    let replacementCharRowsA = 0
    let replacementCharRowsB = 0
    for (const id of allIds) {
      const sA = mapA.get(id)
      const sB = mapB.get(id)
      if (sA !== sB) changedRows += 1
      if (sA && sA.includes('\uFFFD')) replacementCharRowsA += 1
      if (sB && sB.includes('\uFFFD')) replacementCharRowsB += 1
    }
    const digestMatch = hashSourceTableRows(rowsA) === hashSourceTableRows(rowsB)
    if (changedRows > 0 || !digestMatch) consistent = false
    tableDiffs[name] = {
      rowCountA: rowsA.length,
      rowCountB: rowsB.length,
      changedRows,
      replacementCharRowsA,
      replacementCharRowsB,
      digestMatch,
    }
  }

  return { consistent, schemaDiff, tableDiffs }
}

export interface LegacySqlReferenceDataset {
  sourceKind: 'live_dbx_sql'
  sqlSha256: string
  connectionName: string
  database: string
  capturedAt: string
  headers: string[]
  rows: {
    enterpriseKey: string
    rowId: string
    ezsId: number
    eciId: number | null
    cells: Record<string, unknown>
  }[]
  resultSha256: string
}

function hasTopLevelClause(sql: string, keyword: 'WHERE' | 'ORDER BY' | 'LIMIT'): boolean {
  const noComments = sql.replace(/(?:--|#)[^\r\n]*/g, '')
  let depth = 0
  let topLevel = ''
  for (const ch of noComments) {
    if (ch === '(') {
      depth += 1
      continue
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (depth === 0) topLevel += ch
  }
  const re = keyword === 'ORDER BY'
    ? /\bORDER\s+BY\b/i
    : new RegExp(`\\b${keyword}\\b`, 'i')
  return re.test(topLevel)
}

/**
 * Executes the real original legacy SQL directly against DBX (read-only) using
 * deterministic keyset pagination on `(ezs.id, COALESCE(eci.id, 0))`, without
 * altering the query's semantics (including any existing WHERE/ORDER BY/LIMIT).
 */
export async function executeLegacySqlReferenceFromDbx(
  client: DbxReadOnlyClient,
  sqlText: string,
  options: { connectionName?: string, database?: string, pageSize?: number } = {},
): Promise<LegacySqlReferenceDataset> {
  const trimmedSql = sqlText.trim().replace(/;\s*$/, '')
  if (!/^SELECT\b/i.test(trimmedSql)) {
    throw new Error('Legacy reference SQL must start with SELECT')
  }
  const injectedSql = trimmedSql.replace(/^SELECT\b/i, 'SELECT ezs.id AS __ref_ezs_id, eci.id AS __ref_eci_id,')
  const wrapAsSubquery = hasTopLevelClause(trimmedSql, 'WHERE')
    || hasTopLevelClause(trimmedSql, 'ORDER BY')
    || hasTopLevelClause(trimmedSql, 'LIMIT')

  const pageSize = Math.min(Math.max(1, options.pageSize ?? 750), 1000)
  let headers: string[] | null = null
  let prevEzs = -1
  let prevEci = -1
  const rows: LegacySqlReferenceDataset['rows'] = []
  const digestLines: string[] = []

  for (;;) {
    const pageSql = wrapAsSubquery
      ? `SELECT * FROM (${injectedSql}) AS __legacy_ref WHERE (__ref_ezs_id > ${prevEzs} OR (__ref_ezs_id = ${prevEzs} AND COALESCE(__ref_eci_id, 0) > ${prevEci})) ORDER BY __ref_ezs_id ASC, COALESCE(__ref_eci_id, 0) ASC LIMIT ${pageSize}`
      : `${injectedSql}\nWHERE (ezs.id > ${prevEzs} OR (ezs.id = ${prevEzs} AND COALESCE(eci.id, 0) > ${prevEci})) ORDER BY ezs.id ASC, COALESCE(eci.id, 0) ASC LIMIT ${pageSize}`

    const res = await client.query(pageSql, pageSize)
    if (res.columns.length < 2) {
      throw new Error('Legacy reference SQL query did not return injected keyset columns')
    }
    const pageHeaders = res.columns.slice(2)
    if (!headers) {
      headers = pageHeaders
    } else if (headers.length !== pageHeaders.length || headers.some((h, i) => h !== pageHeaders[i])) {
      throw new Error('Legacy reference SQL returned inconsistent headers across pages')
    }
    if (res.rows.length === 0) break

    for (const rawRow of res.rows) {
      const ezsId = Number(rawRow[0])
      const eciId = rawRow[1] == null ? null : Number(rawRow[1])
      const cursorEci = eciId ?? 0
      if (!Number.isFinite(ezsId) || (ezsId < prevEzs) || (ezsId === prevEzs && cursorEci <= prevEci)) {
        throw new Error(`Non-monotonic keyset cursor (${ezsId}, ${cursorEci}) after (${prevEzs}, ${prevEci})`)
      }
      prevEzs = ezsId
      prevEci = cursorEci

      const cells: Record<string, unknown> = {}
      const tuple: unknown[] = [ezsId, eciId]
      for (let i = 0; i < headers.length; i += 1) {
        const val = rawRow[i + 2] === undefined ? null : rawRow[i + 2]
        cells[headers[i]!] = val
        tuple.push(val)
      }
      const rawCc = cells['统一社会信用代码']
      const normCc = normalizeLegacyCreditCode(rawCc)
      const enterpriseKey = normCc ? `USCC:${normCc}` : `BLANK_EZS_ID:${ezsId}`
      rows.push({
        enterpriseKey,
        rowId: `${ezsId}:${eciId ?? 0}`,
        ezsId,
        eciId,
        cells,
      })
      digestLines.push(JSON.stringify(tuple))
    }

    if (res.rows.length < pageSize) break
  }

  return {
    sourceKind: 'live_dbx_sql',
    sqlSha256: sha256Hex(sqlText),
    connectionName: options.connectionName ?? 'local',
    database: options.database ?? 'nb_zjtx',
    capturedAt: new Date().toISOString(),
    headers: headers ?? [],
    rows,
    resultSha256: sha256Hex(digestLines.join('\n')),
  }
}

export async function collectFrozenSnapshotFromDbx(
  client: DbxReadOnlyClient,
  options: { connectionName?: string, database?: string, statisticalYear?: number, includeCluePool?: boolean } = {},
): Promise<FrozenLegacySnapshot> {
  const connectionName = options.connectionName ?? 'local'
  const database = options.database ?? 'nb_zjtx'
  const statisticalYear = options.statisticalYear ?? 2026
  const includeCluePool = options.includeCluePool ?? true
  const readTables = [
    'enterprise_zjtx_summary',
    'enterprise_mentoring',
    'enterprise_mentoring_detail_ai',
    'enterprise_cultivation_info',
    ...(includeCluePool ? ['enterprise_clue_pool'] : []),
  ]
  const capturedBeforeUtc = new Date().toISOString()

  const schemaSql = [
    'SELECT TABLE_NAME, ORDINAL_POSITION, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_COMMENT',
    'FROM information_schema.columns',
    `WHERE table_schema = '${database}'`,
    `AND table_name IN (${readTables.map(t => `'${t}'`).join(', ')})`,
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

  // Read sequentially to keep single-connection DBX keyset reads clean and deterministic
  const summaryRows = await client.readTableById<LegacySummaryRow>('enterprise_zjtx_summary', '*', 1000)
  const mentoringRows = await client.readTableById<LegacyMentoringRow>('enterprise_mentoring', '*', 1000)
  const mentoringDetailAiRows = await client.readTableById<LegacyMentoringDetailAiRow>('enterprise_mentoring_detail_ai', '*', 1000)
  const cultivationInfoRows = await client.readTableById<LegacyCultivationInfoRow>('enterprise_cultivation_info', '*', 1000)
  const cluePoolRows = includeCluePool
    ? await client.readTableById<LegacyCluePoolRow>('enterprise_clue_pool', '*', 1000)
    : undefined

  const capturedAfterUtc = new Date().toISOString()

  return {
    metadata: {
      connectionName,
      database,
      capturedAt: capturedAfterUtc,
      statisticalYear,
      consistencySource: {
        mode: 'dbx_mcp_keyset_paginated_non_transactional',
        readTables,
        capturedBeforeUtc,
        capturedAfterUtc,
        notes: 'Each table was read via independent read-only dbx_query keyset pagination (no multi-query REPEATABLE READ transaction in dbx-mcp); verify revision stability with a second capture or live SQL reference comparison.',
      },
    },
    schemaColumns,
    summaryRows,
    mentoringRows,
    mentoringDetailAiRows,
    cultivationInfoRows,
    ...(cluePoolRows !== undefined ? { cluePoolRows } : {}),
  }
}
