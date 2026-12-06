import { LEGACY_147_FIELD_CATALOG, type FieldValueKind } from './field-catalog.ts'
import { sha256Hex, stableJsonHash } from './privacy-guard.ts'

export interface ExportTableDataset {
  headers: readonly string[]
  rows: readonly {
    /** Stable enterprise key (e.g. normalized USCC or BLANK_EZS_ID:<id>) */
    enterpriseKey: string
    /** Optional raw row identifier (e.g. ezs.id or ezs.id:eci.id) */
    rowId?: string
    cells: Record<string, unknown>
  }[]
}

export type CellDiffKind =
  | 'null_vs_empty_string'
  | 'null_vs_value'
  | 'numeric_value_mismatch'
  | 'numeric_format_only_diff'
  | 'interval_mismatch'
  | 'value_mismatch'

export interface KnownLegacyRule {
  id: string
  category: 'eci_expansion_duplicate' | 'cell_header_exception' | 'key_exception'
  header?: string
  enterpriseKeyHash?: string
  description: string
}

export interface RedactedCellDiff {
  enterpriseKeyHash: string
  header: string
  diffKind: CellDiffKind
  classification: 'known_legacy_diff' | 'new_regression'
  matchedRuleId: string | null
  baselineType: string
  candidateType: string
  baselineValueHash: string
  candidateValueHash: string
}

export interface DetailedCellDiff extends RedactedCellDiff {
  enterpriseKey: string
  baselineValue: unknown
  candidateValue: unknown
}

export interface HeaderOrderComparison {
  exactMatch: boolean
  missingInCandidate: string[]
  extraInCandidate: string[]
  orderMismatches: { index: number, baselineHeader: string, candidateHeader: string }[]
}

export interface ReconcileSummaryReport {
  passed: boolean
  headerOrder: HeaderOrderComparison
  enterpriseSet: {
    baselineRowCount: number
    candidateRowCount: number
    baselineUniqueKeys: number
    candidateUniqueKeys: number
    onlyInBaselineCount: number
    onlyInCandidateCount: number
    bothSidesMissingCount: number
    onlyInBaselineKeyHashes: string[]
    onlyInCandidateKeyHashes: string[]
    bothSidesMissingKeyHashes: string[]
  }
  duplicateKeys: {
    baselineDuplicateKeyCount: number
    baselineDuplicateExtraRows: number
    candidateDuplicateKeyCount: number
    candidateDuplicateExtraRows: number
    bothSidesDuplicateKeyCount: number
    knownLegacyDuplicateCount: number
    newRegressionDuplicateCount: number
    baselineDuplicateKeyHashes: string[]
    candidateDuplicateKeyHashes: string[]
    bothSidesDuplicateKeyHashes: string[]
  }
  cellComparison: {
    comparedRows: number
    comparedCells: number
    totalDiffCount: number
    knownLegacyDiffCount: number
    newRegressionDiffCount: number
    diffCountsByKind: Record<CellDiffKind, number>
    diffCountsByHeader: Record<string, number>
    sampleRegressions: RedactedCellDiff[]
    sampleKnownLegacyDiffs: RedactedCellDiff[]
  }
  reportDigest: string
}

export interface ReconcileOutput {
  summary: ReconcileSummaryReport
  /** Contains raw keys/values — MUST ONLY be written outside Git if persisted */
  detailedDiffs: DetailedCellDiff[]
}

export interface ReconcileOptions {
  /** Optional universe of expected enterprise keys to detect keys missing on BOTH sides */
  expectedEnterpriseKeys?: readonly string[]
  /** Known legacy discrepancies to separate from new regressions */
  knownLegacyRules?: readonly KnownLegacyRule[]
  /** Optional map of header -> FieldValueKind (defaults to LEGACY_147_FIELD_CATALOG) */
  headerValueKinds?: ReadonlyMap<string, FieldValueKind>
  /** Numeric tolerance for exact numeric fields (default 0) */
  numericTolerance?: number
  /** Whether numeric format-only diffs (e.g. "100.00" vs 100) count as regressions (default false) */
  strictNumericFormat?: boolean
  /** Max sample diff items in summary (default 50) */
  maxSummarySamples?: number
}

function buildDefaultHeaderValueKinds(): Map<string, FieldValueKind> {
  const map = new Map<string, FieldValueKind>()
  for (const spec of LEGACY_147_FIELD_CATALOG) {
    if (spec.exportHeader) {
      map.set(spec.exportHeader, spec.valueKind)
    }
  }
  return map
}

function hashKey(key: string): string {
  return sha256Hex(key).slice(0, 12)
}

function valueTypeTag(val: unknown): string {
  if (val === null || val === undefined) return 'null'
  if (typeof val === 'string' && val === '') return 'empty_string'
  return typeof val
}

function parseStrictFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null
  if (typeof val !== 'string') return null
  const trimmed = val.trim()
  if (trimmed === '' || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) return null
  const n = Number(trimmed)
  return Number.isFinite(n) ? n : null
}

export function compareCellValues(
  baselineVal: unknown,
  candidateVal: unknown,
  valueKind: FieldValueKind | undefined,
  numericTolerance = 0,
): CellDiffKind | null {
  const bNull = baselineVal === null || baselineVal === undefined
  const cNull = candidateVal === null || candidateVal === undefined

  if (bNull && cNull) return null
  if (bNull || cNull) {
    const other = bNull ? candidateVal : baselineVal
    if (other === '') return 'null_vs_empty_string'
    return 'null_vs_value'
  }

  if (valueKind === 'interval') {
    const bStr = String(baselineVal).trim()
    const cStr = String(candidateVal).trim()
    return bStr === cStr ? null : 'interval_mismatch'
  }

  if (valueKind === 'exact' || valueKind === 'mixed_exact_and_interval') {
    const bNum = parseStrictFiniteNumber(baselineVal)
    const cNum = parseStrictFiniteNumber(candidateVal)
    if (bNum !== null && cNum !== null) {
      if (Math.abs(bNum - cNum) <= numericTolerance) {
        return String(baselineVal).trim() === String(candidateVal).trim() ? null : 'numeric_format_only_diff'
      }
      return 'numeric_value_mismatch'
    }
    if (bNum !== null || cNum !== null) {
      return valueKind === 'mixed_exact_and_interval' ? 'interval_mismatch' : 'numeric_value_mismatch'
    }
  }

  const bStr = String(baselineVal)
  const cStr = String(candidateVal)
  return bStr === cStr ? null : 'value_mismatch'
}

export function compareHeaders(
  baselineHeaders: readonly string[],
  candidateHeaders: readonly string[],
): HeaderOrderComparison {
  const bSet = new Set(baselineHeaders)
  const cSet = new Set(candidateHeaders)
  const missingInCandidate = baselineHeaders.filter(h => !cSet.has(h))
  const extraInCandidate = candidateHeaders.filter(h => !bSet.has(h))
  const orderMismatches: { index: number, baselineHeader: string, candidateHeader: string }[] = []
  const minLen = Math.min(baselineHeaders.length, candidateHeaders.length)
  for (let i = 0; i < minLen; i += 1) {
    if (baselineHeaders[i] !== candidateHeaders[i]) {
      orderMismatches.push({
        index: i,
        baselineHeader: baselineHeaders[i]!,
        candidateHeader: candidateHeaders[i]!,
      })
    }
  }
  const exactMatch = missingInCandidate.length === 0
    && extraInCandidate.length === 0
    && orderMismatches.length === 0
    && baselineHeaders.length === candidateHeaders.length

  return {
    exactMatch,
    missingInCandidate,
    extraInCandidate,
    orderMismatches,
  }
}

export function reconcileExportDatasets(
  baseline: ExportTableDataset,
  candidate: ExportTableDataset,
  options: ReconcileOptions = {},
): ReconcileOutput {
  const headerValueKinds = options.headerValueKinds ?? buildDefaultHeaderValueKinds()
  const numericTolerance = options.numericTolerance ?? 0
  const strictNumericFormat = options.strictNumericFormat ?? false
  const maxSummarySamples = options.maxSummarySamples ?? 50
  const rules = options.knownLegacyRules ?? []

  const headerOrder = compareHeaders(baseline.headers, candidate.headers)
  const commonHeaders = baseline.headers.filter(h => candidate.headers.includes(h))

  const groupRows = (rows: ExportTableDataset['rows']) => {
    const map = new Map<string, ExportTableDataset['rows'][number][]>()
    for (const r of rows) {
      const list = map.get(r.enterpriseKey)
      if (list) list.push(r)
      else map.set(r.enterpriseKey, [r])
    }
    return map
  }

  const bMap = groupRows(baseline.rows)
  const cMap = groupRows(candidate.rows)

  const bKeys = [...bMap.keys()].sort((a, b) => a.localeCompare(b, 'en'))
  const cKeys = [...cMap.keys()].sort((a, b) => a.localeCompare(b, 'en'))

  const onlyInBaseline = bKeys.filter(k => !cMap.has(k))
  const onlyInCandidate = cKeys.filter(k => !bMap.has(k))
  const bothSidesMissing = [...new Set(options.expectedEnterpriseKeys ?? [])]
    .filter(k => !bMap.has(k) && !cMap.has(k))
    .sort((a, b) => a.localeCompare(b, 'en'))

  const bDupKeys = bKeys.filter(k => (bMap.get(k)?.length ?? 0) > 1)
  const cDupKeys = cKeys.filter(k => (cMap.get(k)?.length ?? 0) > 1)
  const cDupSet = new Set(cDupKeys)
  const bothDupKeys = bDupKeys.filter(k => cDupSet.has(k))

  const baselineDuplicateExtraRows = bDupKeys.reduce((acc, k) => acc + (bMap.get(k)!.length - 1), 0)
  const candidateDuplicateExtraRows = cDupKeys.reduce((acc, k) => acc + (cMap.get(k)!.length - 1), 0)

  const allowBaselineEciDuplicates = rules.some(r => r.category === 'eci_expansion_duplicate')
  const knownLegacyDuplicateCount = allowBaselineEciDuplicates
    ? bDupKeys.filter(k => !cDupSet.has(k)).length
    : 0
  const newRegressionDuplicateCount = cDupKeys.length + (allowBaselineEciDuplicates ? 0 : bDupKeys.length)

  const diffCountsByKind: Record<CellDiffKind, number> = {
    null_vs_empty_string: 0,
    null_vs_value: 0,
    numeric_value_mismatch: 0,
    numeric_format_only_diff: 0,
    interval_mismatch: 0,
    value_mismatch: 0,
  }
  const diffCountsByHeader: Record<string, number> = {}
  const detailedDiffs: DetailedCellDiff[] = []

  let comparedRows = 0
  let comparedCells = 0
  let knownLegacyDiffCount = 0
  let newRegressionDiffCount = 0

  const matchCellRule = (header: string, keyHash: string): KnownLegacyRule | undefined =>
    rules.find(r =>
      (r.category === 'cell_header_exception' && r.header === header)
      || (r.category === 'key_exception' && r.enterpriseKeyHash === keyHash),
    )

  for (const key of bKeys) {
    if (!cMap.has(key)) continue
    const bRows = bMap.get(key)!
    const cRows = cMap.get(key)!
    const bRow = bRows[0]!
    const cRow = cRows[0]!
    const keyHash = hashKey(key)
    comparedRows += 1

    for (const header of commonHeaders) {
      comparedCells += 1
      const bVal = bRow.cells[header] ?? null
      const cVal = cRow.cells[header] ?? null
      const kind = compareCellValues(bVal, cVal, headerValueKinds.get(header), numericTolerance)
      if (!kind) continue
      if (kind === 'numeric_format_only_diff' && !strictNumericFormat) {
        diffCountsByKind[kind] += 1
        continue
      }

      const rule = matchCellRule(header, keyHash)
      const classification = rule ? 'known_legacy_diff' : 'new_regression'
      if (classification === 'known_legacy_diff') knownLegacyDiffCount += 1
      else newRegressionDiffCount += 1

      diffCountsByKind[kind] += 1
      diffCountsByHeader[header] = (diffCountsByHeader[header] ?? 0) + 1

      detailedDiffs.push({
        enterpriseKey: key,
        enterpriseKeyHash: keyHash,
        header,
        diffKind: kind,
        classification,
        matchedRuleId: rule?.id ?? null,
        baselineType: valueTypeTag(bVal),
        candidateType: valueTypeTag(cVal),
        baselineValueHash: sha256Hex(JSON.stringify(bVal)).slice(0, 12),
        candidateValueHash: sha256Hex(JSON.stringify(cVal)).slice(0, 12),
        baselineValue: bVal,
        candidateValue: cVal,
      })
    }
  }

  const stripRaw = (d: DetailedCellDiff): RedactedCellDiff => ({
    enterpriseKeyHash: d.enterpriseKeyHash,
    header: d.header,
    diffKind: d.diffKind,
    classification: d.classification,
    matchedRuleId: d.matchedRuleId,
    baselineType: d.baselineType,
    candidateType: d.candidateType,
    baselineValueHash: d.baselineValueHash,
    candidateValueHash: d.candidateValueHash,
  })

  const sampleRegressions = detailedDiffs
    .filter(d => d.classification === 'new_regression')
    .slice(0, maxSummarySamples)
    .map(stripRaw)

  const sampleKnownLegacyDiffs = detailedDiffs
    .filter(d => d.classification === 'known_legacy_diff')
    .slice(0, maxSummarySamples)
    .map(stripRaw)

  const passed = headerOrder.exactMatch
    && onlyInBaseline.length === 0
    && onlyInCandidate.length === 0
    && bothSidesMissing.length === 0
    && newRegressionDuplicateCount === 0
    && newRegressionDiffCount === 0

  const summaryCore = {
    passed,
    headerOrder,
    enterpriseSet: {
      baselineRowCount: baseline.rows.length,
      candidateRowCount: candidate.rows.length,
      baselineUniqueKeys: bKeys.length,
      candidateUniqueKeys: cKeys.length,
      onlyInBaselineCount: onlyInBaseline.length,
      onlyInCandidateCount: onlyInCandidate.length,
      bothSidesMissingCount: bothSidesMissing.length,
      onlyInBaselineKeyHashes: onlyInBaseline.slice(0, maxSummarySamples).map(hashKey),
      onlyInCandidateKeyHashes: onlyInCandidate.slice(0, maxSummarySamples).map(hashKey),
      bothSidesMissingKeyHashes: bothSidesMissing.slice(0, maxSummarySamples).map(hashKey),
    },
    duplicateKeys: {
      baselineDuplicateKeyCount: bDupKeys.length,
      baselineDuplicateExtraRows,
      candidateDuplicateKeyCount: cDupKeys.length,
      candidateDuplicateExtraRows,
      bothSidesDuplicateKeyCount: bothDupKeys.length,
      knownLegacyDuplicateCount,
      newRegressionDuplicateCount,
      baselineDuplicateKeyHashes: bDupKeys.slice(0, maxSummarySamples).map(hashKey),
      candidateDuplicateKeyHashes: cDupKeys.slice(0, maxSummarySamples).map(hashKey),
      bothSidesDuplicateKeyHashes: bothDupKeys.slice(0, maxSummarySamples).map(hashKey),
    },
    cellComparison: {
      comparedRows,
      comparedCells,
      totalDiffCount: detailedDiffs.length,
      knownLegacyDiffCount,
      newRegressionDiffCount,
      diffCountsByKind,
      diffCountsByHeader,
      sampleRegressions,
      sampleKnownLegacyDiffs,
    },
  }

  return {
    summary: {
      ...summaryCore,
      reportDigest: stableJsonHash(summaryCore),
    },
    detailedDiffs,
  }
}
