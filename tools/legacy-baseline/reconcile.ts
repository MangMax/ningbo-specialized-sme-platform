import { LEGACY_147_FIELD_CATALOG, type FieldValueKind } from './field-catalog.ts'
import { sha256Hex, stableJsonHash } from './privacy-guard.ts'

export interface ExportTableDataset {
  headers: readonly string[]
  rows: readonly {
    /** Stable enterprise key (e.g. normalized USCC or BLANK_EZS_ID:<id>) */
    enterpriseKey: string
    /** Optional raw row identifier (e.g. ezs.id or ezs.id:eci.id) */
    rowId?: string
    /** Optional explicit summary row id and cultivation record id for ECI expansion verification */
    ezsId?: number
    eciId?: number | null
    cells: Record<string, unknown>
  }[]
}

export type CellDiffKind =
  | 'missing_field_vs_null'
  | 'missing_field_vs_value'
  | 'null_vs_empty_string'
  | 'null_vs_value'
  | 'type_mismatch'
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

export interface RowOrderComparison {
  exactMatch: boolean
  comparedKeyCount: number
  orderMismatchCount: number
  sampleOrderMismatches: { index: number, baselineKeyHash: string, candidateKeyHash: string }[]
}

export interface ReconcileSummaryReport {
  passed: boolean
  headerOrder: HeaderOrderComparison
  rowOrder: RowOrderComparison
  enterpriseSet: {
    baselineRowCount: number
    candidateRowCount: number
    baselineUniqueKeys: number
    candidateUniqueKeys: number
    onlyInBaselineCount: number
    onlyInCandidateCount: number
    bothSidesMissingCount: number
    unexpectedSharedCount: number
    unexpectedInBaselineCount: number
    unexpectedInCandidateCount: number
    onlyInBaselineKeyHashes: string[]
    onlyInCandidateKeyHashes: string[]
    bothSidesMissingKeyHashes: string[]
    unexpectedSharedKeyHashes: string[]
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
  /** Optional universe of expected enterprise keys to detect keys missing on BOTH sides or unexpected extras */
  expectedEnterpriseKeys?: readonly string[]
  /** Known legacy discrepancies to separate from new regressions */
  knownLegacyRules?: readonly KnownLegacyRule[]
  /** Optional map of header -> FieldValueKind (defaults to LEGACY_147_FIELD_CATALOG) */
  headerValueKinds?: ReadonlyMap<string, FieldValueKind>
  /** Numeric tolerance for exact numeric fields (default 0) */
  numericTolerance?: number | string
  /** Whether numeric format-only diffs (e.g. "100.00" vs 100) count as regressions (default false) */
  strictNumericFormat?: boolean
  /** Whether to ignore distinct enterprise key ordering between baseline and candidate (default false) */
  ignoreRowOrder?: boolean
  /** Max sample diff items in summary (default 50) */
  maxSummarySamples?: number
}

const MISSING_CELL = Symbol('MISSING_CELL')
const EXACT_JSON_NUMBER_BRAND = Symbol('EXACT_JSON_NUMBER')

export interface ExactJsonNumber {
  readonly [EXACT_JSON_NUMBER_BRAND]: true
  readonly raw: string
  readonly numericValue: number
}

export function createExactJsonNumber(raw: string, numericValue = Number(raw)): ExactJsonNumber {
  return {
    [EXACT_JSON_NUMBER_BRAND]: true,
    raw,
    numericValue,
  }
}

export function isExactJsonNumber(val: unknown): val is ExactJsonNumber {
  return typeof val === 'object' && val !== null && EXACT_JSON_NUMBER_BRAND in val
}

type JsonReviverWithContext = (this: unknown, key: string, value: unknown, context?: { source?: string }) => unknown
const parseJsonWithSource = JSON.parse as (text: string, reviver?: JsonReviverWithContext) => unknown

function exactNumberReviver(_key: string, value: unknown, context?: { source?: string }): unknown {
  if (typeof value === 'number') {
    if (!context || typeof context.source !== 'string') {
      throw new Error('JSON.parse reviver context.source is unavailable; cannot preserve exact numeric literals')
    }
    return createExactJsonNumber(context.source, value)
  }
  return value
}

function unwrapNumericField(val: unknown): number | null | undefined {
  if (val === undefined || val === null) return val
  if (isExactJsonNumber(val)) return val.numericValue
  return typeof val === 'number' ? val : Number(val)
}

function normalizeParsedDatasetRow(rawRow: unknown): ExportTableDataset['rows'][number] {
  if (!rawRow || typeof rawRow !== 'object') {
    throw new Error('Dataset row must be a JSON object')
  }
  const row = rawRow as Record<string, unknown>
  if (typeof row.enterpriseKey !== 'string' || !row.cells || typeof row.cells !== 'object' || Array.isArray(row.cells)) {
    throw new Error('Dataset row must contain string enterpriseKey and object cells')
  }
  const normalized: ExportTableDataset['rows'][number] = {
    enterpriseKey: row.enterpriseKey,
    cells: row.cells as Record<string, unknown>,
  }
  if (row.rowId !== undefined) normalized.rowId = String(row.rowId)
  if (row.ezsId !== undefined) {
    const ezs = unwrapNumericField(row.ezsId)
    if (ezs !== undefined && ezs !== null) normalized.ezsId = ezs
  }
  if (row.eciId !== undefined) {
    normalized.eciId = unwrapNumericField(row.eciId) ?? null
  }
  return normalized
}

export function parseExportDatasetJson(raw: string, label = 'dataset'): ExportTableDataset {
  const parsed = parseJsonWithSource(raw, exactNumberReviver) as { headers?: unknown, rows?: unknown }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.headers) || !Array.isArray(parsed.rows)) {
    throw new Error(`${label} JSON must contain { headers, rows }`)
  }
  return {
    headers: parsed.headers.map(h => String(h)),
    rows: parsed.rows.map(r => normalizeParsedDatasetRow(r)),
  }
}

export function parseExportDatasetNdjson(raw: string, label = 'dataset'): ExportTableDataset {
  const lines = raw.split(/\r?\n/).filter(l => l.trim().length > 0)
  if (lines.length === 0) throw new Error(`${label} NDJSON is empty`)
  const first = JSON.parse(lines[0]!) as { __meta?: boolean, headers?: unknown }
  if (!first.__meta || !Array.isArray(first.headers)) {
    throw new Error(`${label} NDJSON missing header metadata line`)
  }
  const rows = lines.slice(1).map(l => normalizeParsedDatasetRow(parseJsonWithSource(l, exactNumberReviver)))
  return {
    headers: first.headers.map(h => String(h)),
    rows,
  }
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

function logicalTypeOf(val: unknown): string {
  if (isExactJsonNumber(val)) return 'number'
  return typeof val
}

function rawTextOf(val: unknown): string {
  if (isExactJsonNumber(val)) return val.raw
  return String(val)
}

function valueTypeTag(val: unknown): string {
  if (val === MISSING_CELL) return 'missing_field'
  if (val === null || val === undefined) return 'null'
  if (isExactJsonNumber(val)) return 'number'
  if (typeof val === 'string' && val === '') return 'empty_string'
  return typeof val
}

function serializeCellForHash(val: unknown): string {
  if (val === MISSING_CELL) return '__MISSING_FIELD__'
  if (isExactJsonNumber(val)) return val.raw
  return JSON.stringify(val)
}

function unwrapCellForDetail(val: unknown): unknown {
  if (val === MISSING_CELL) return undefined
  if (isExactJsonNumber(val)) {
    return String(val.numericValue) === val.raw ? val.numericValue : val.raw
  }
  return val
}

interface ExactDecimal {
  scaled: bigint
  scale: number
}

function parseExactDecimalString(rawInput: string): ExactDecimal | null {
  const raw = rawInput.trim()
  if (raw === '') return null
  const sciMatch = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(raw)
  if (!sciMatch) return null
  const sign = sciMatch[1] === '-' ? '-' : ''
  const intPart = sciMatch[2] ?? '0'
  const fracPart = sciMatch[3] ?? sciMatch[4] ?? ''
  const exp = sciMatch[5] !== undefined ? Number(sciMatch[5]) : 0
  if (!Number.isSafeInteger(exp) || Math.abs(exp) > 10000) return null
  const digits = `${intPart}${fracPart}`
  const scale = fracPart.length - exp
  if (scale >= 0) {
    return { scaled: BigInt(`${sign}${digits}`), scale }
  }
  return { scaled: BigInt(`${sign}${digits}${'0'.repeat(-scale)}`), scale: 0 }
}

function parseExactDecimal(val: unknown): ExactDecimal | null {
  if (isExactJsonNumber(val)) {
    return parseExactDecimalString(val.raw)
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return null
    return parseExactDecimalString(String(val))
  }
  if (typeof val === 'string') {
    return parseExactDecimalString(val)
  }
  return null
}

function exactDecimalAbsDiffWithinTolerance(
  a: ExactDecimal,
  b: ExactDecimal,
  tolerance: ExactDecimal,
): boolean {
  const maxScale = Math.max(a.scale, b.scale, tolerance.scale)
  const scaleUp = (d: ExactDecimal): bigint =>
    d.scaled * (10n ** BigInt(maxScale - d.scale))
  const av = scaleUp(a)
  const bv = scaleUp(b)
  const tv = scaleUp(tolerance)
  const diff = av >= bv ? av - bv : bv - av
  return diff <= tv
}

export function compareCellValues(
  baselineVal: unknown,
  candidateVal: unknown,
  valueKind: FieldValueKind | undefined,
  numericTolerance: number | string = 0,
): CellDiffKind | null {
  const bMissing = baselineVal === MISSING_CELL || baselineVal === undefined
  const cMissing = candidateVal === MISSING_CELL || candidateVal === undefined
  if (bMissing && cMissing) return null
  if (bMissing || cMissing) {
    const other = bMissing ? candidateVal : baselineVal
    return other === null ? 'missing_field_vs_null' : 'missing_field_vs_value'
  }

  const bNull = baselineVal === null
  const cNull = candidateVal === null
  if (bNull && cNull) return null
  if (bNull || cNull) {
    const other = bNull ? candidateVal : baselineVal
    if (other === '') return 'null_vs_empty_string'
    return 'null_vs_value'
  }

  if (valueKind === 'interval') {
    if (logicalTypeOf(baselineVal) !== logicalTypeOf(candidateVal)) return 'type_mismatch'
    const bStr = rawTextOf(baselineVal).trim()
    const cStr = rawTextOf(candidateVal).trim()
    return bStr === cStr ? null : 'interval_mismatch'
  }

  if (valueKind === 'exact' || valueKind === 'mixed_exact_and_interval') {
    const bDec = parseExactDecimal(baselineVal)
    const cDec = parseExactDecimal(candidateVal)
    const tolDec = parseExactDecimal(numericTolerance) ?? { scaled: 0n, scale: 0 }
    if (bDec !== null && cDec !== null) {
      if (exactDecimalAbsDiffWithinTolerance(bDec, cDec, tolDec)) {
        if (logicalTypeOf(baselineVal) !== logicalTypeOf(candidateVal)) {
          return 'numeric_format_only_diff'
        }
        return rawTextOf(baselineVal).trim() === rawTextOf(candidateVal).trim() ? null : 'numeric_format_only_diff'
      }
      return 'numeric_value_mismatch'
    }
    if (bDec !== null || cDec !== null) {
      return valueKind === 'mixed_exact_and_interval' ? 'interval_mismatch' : 'numeric_value_mismatch'
    }
  }

  if (logicalTypeOf(baselineVal) !== logicalTypeOf(candidateVal)) {
    return 'type_mismatch'
  }

  const bStr = rawTextOf(baselineVal)
  const cStr = rawTextOf(candidateVal)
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

function readCell(cells: Record<string, unknown>, header: string): unknown {
  if (!Object.hasOwn(cells, header) || cells[header] === undefined) return MISSING_CELL
  return cells[header]
}

function extractEciExpansionIdentity(row: ExportTableDataset['rows'][number]): { ezsId: string, eciId: string } | null {
  if (row.eciId !== undefined && row.eciId !== null && Number.isFinite(row.eciId) && row.eciId > 0) {
    const ezsPart = row.ezsId !== undefined ? String(row.ezsId) : (row.rowId?.split(':')[0] ?? row.enterpriseKey)
    return { ezsId: ezsPart, eciId: String(row.eciId) }
  }
  if (row.rowId) {
    const parts = row.rowId.split(':')
    if (parts.length === 2 && parts[0] && parts[1] && /^\d+$/.test(parts[1]) && Number(parts[1]) > 0) {
      return { ezsId: parts[0], eciId: parts[1] }
    }
  }
  return null
}

function isVerifiedEciExpansionGroup(
  bRows: readonly ExportTableDataset['rows'][number][],
  commonHeaders: readonly string[],
  headerValueKinds: ReadonlyMap<string, FieldValueKind>,
  numericTolerance: number | string,
  strictNumericFormat: boolean,
): boolean {
  if (bRows.length <= 1) return false
  const eciIds = new Set<string>()
  let sharedEzsId: string | null = null
  for (const r of bRows) {
    const ident = extractEciExpansionIdentity(r)
    if (!ident) return false
    if (sharedEzsId === null) sharedEzsId = ident.ezsId
    else if (sharedEzsId !== ident.ezsId) return false
    if (eciIds.has(ident.eciId)) return false
    eciIds.add(ident.eciId)
  }
  // Every expanded row must have identical cell values to bRows[0] across all compared headers
  const first = bRows[0]!
  for (let i = 1; i < bRows.length; i += 1) {
    const other = bRows[i]!
    for (const header of commonHeaders) {
      const a = readCell(first.cells, header)
      const b = readCell(other.cells, header)
      const kind = compareCellValues(a, b, headerValueKinds.get(header), numericTolerance)
      if (!kind) continue
      if (kind === 'numeric_format_only_diff' && !strictNumericFormat) continue
      return false
    }
  }
  return true
}

export function reconcileExportDatasets(
  baseline: ExportTableDataset,
  candidate: ExportTableDataset,
  options: ReconcileOptions = {},
): ReconcileOutput {
  const headerValueKinds = options.headerValueKinds ?? buildDefaultHeaderValueKinds()
  const numericTolerance = options.numericTolerance ?? 0
  const strictNumericFormat = options.strictNumericFormat ?? false
  const ignoreRowOrder = options.ignoreRowOrder ?? false
  const maxSummarySamples = options.maxSummarySamples ?? 50
  const rules = options.knownLegacyRules ?? []

  const headerOrder = compareHeaders(baseline.headers, candidate.headers)
  const commonHeaders = baseline.headers.filter(h => candidate.headers.includes(h))

  const groupRows = (rows: ExportTableDataset['rows']) => {
    const map = new Map<string, ExportTableDataset['rows'][number][]>()
    const orderedKeys: string[] = []
    for (const r of rows) {
      const list = map.get(r.enterpriseKey)
      if (list) list.push(r)
      else {
        map.set(r.enterpriseKey, [r])
        orderedKeys.push(r.enterpriseKey)
      }
    }
    return { map, orderedKeys }
  }

  const { map: bMap, orderedKeys: bOrderedKeys } = groupRows(baseline.rows)
  const { map: cMap, orderedKeys: cOrderedKeys } = groupRows(candidate.rows)

  const bKeys = [...bMap.keys()].sort((a, b) => a.localeCompare(b, 'en'))
  const cKeys = [...cMap.keys()].sort((a, b) => a.localeCompare(b, 'en'))

  const onlyInBaseline = bKeys.filter(k => !cMap.has(k))
  const onlyInCandidate = cKeys.filter(k => !bMap.has(k))
  const expectedSet = options.expectedEnterpriseKeys ? new Set(options.expectedEnterpriseKeys) : null
  const bothSidesMissing = expectedSet
    ? [...expectedSet].filter(k => !bMap.has(k) && !cMap.has(k)).sort((a, b) => a.localeCompare(b, 'en'))
    : []
  const unexpectedInBaseline = expectedSet
    ? bKeys.filter(k => !expectedSet.has(k))
    : []
  const unexpectedInCandidate = expectedSet
    ? cKeys.filter(k => !expectedSet.has(k))
    : []
  const unexpectedShared = expectedSet
    ? bKeys.filter(k => cMap.has(k) && !expectedSet.has(k))
    : []

  // Row order comparison over shared distinct enterprise keys in appearance order
  const bCommonOrder = bOrderedKeys.filter(k => cMap.has(k))
  const cCommonOrder = cOrderedKeys.filter(k => bMap.has(k))
  const sampleOrderMismatches: RowOrderComparison['sampleOrderMismatches'] = []
  let orderMismatchCount = 0
  const minCommonOrderLen = Math.min(bCommonOrder.length, cCommonOrder.length)
  for (let i = 0; i < minCommonOrderLen; i += 1) {
    if (bCommonOrder[i] !== cCommonOrder[i]) {
      orderMismatchCount += 1
      if (sampleOrderMismatches.length < maxSummarySamples) {
        sampleOrderMismatches.push({
          index: i,
          baselineKeyHash: hashKey(bCommonOrder[i]!),
          candidateKeyHash: hashKey(cCommonOrder[i]!),
        })
      }
    }
  }
  const rowOrder: RowOrderComparison = {
    exactMatch: orderMismatchCount === 0 && bCommonOrder.length === cCommonOrder.length,
    comparedKeyCount: minCommonOrderLen,
    orderMismatchCount,
    sampleOrderMismatches,
  }

  const bDupKeys = bKeys.filter(k => (bMap.get(k)?.length ?? 0) > 1)
  const cDupKeys = cKeys.filter(k => (cMap.get(k)?.length ?? 0) > 1)
  const cDupSet = new Set(cDupKeys)
  const bothDupKeys = bDupKeys.filter(k => cDupSet.has(k))

  const baselineDuplicateExtraRows = bDupKeys.reduce((acc, k) => acc + (bMap.get(k)!.length - 1), 0)
  const candidateDuplicateExtraRows = cDupKeys.reduce((acc, k) => acc + (cMap.get(k)!.length - 1), 0)

  const matchEciRule = (keyHash: string): KnownLegacyRule | undefined =>
    rules.find(r =>
      r.category === 'eci_expansion_duplicate'
      && (r.enterpriseKeyHash === undefined || r.enterpriseKeyHash === keyHash),
    )

  let knownLegacyDuplicateCount = 0
  let baselineRegressionDuplicateCount = 0
  for (const k of bDupKeys) {
    if (cDupSet.has(k)) {
      // Both sides duplicated: never a known legacy-only ECI expansion
      continue
    }
    const keyHash = hashKey(k)
    const rule = matchEciRule(keyHash)
    const bRows = bMap.get(k)!
    const candidatePresentSingle = (cMap.get(k)?.length ?? 0) === 1
    if (
      rule
      && candidatePresentSingle
      && isVerifiedEciExpansionGroup(bRows, commonHeaders, headerValueKinds, numericTolerance, strictNumericFormat)
    ) {
      knownLegacyDuplicateCount += 1
    } else {
      baselineRegressionDuplicateCount += 1
    }
  }
  const newRegressionDuplicateCount = cDupKeys.length + baselineRegressionDuplicateCount

  const diffCountsByKind: Record<CellDiffKind, number> = {
    missing_field_vs_null: 0,
    missing_field_vs_value: 0,
    null_vs_empty_string: 0,
    null_vs_value: 0,
    type_mismatch: 0,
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
    const cRow = cRows[0]!
    const keyHash = hashKey(key)
    comparedRows += 1

    // Compare every baseline row for this key against the candidate row (so expanded rows with differing values are never hidden)
    const rowsToCompare = bRows
    for (let rowIdx = 0; rowIdx < rowsToCompare.length; rowIdx += 1) {
      const bRow = rowsToCompare[rowIdx]!
      for (const header of commonHeaders) {
        if (rowIdx === 0) comparedCells += 1
        const bVal = readCell(bRow.cells, header)
        const cVal = readCell(cRow.cells, header)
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

        const bSerialized = serializeCellForHash(bVal)
        const cSerialized = serializeCellForHash(cVal)

        detailedDiffs.push({
          enterpriseKey: key,
          enterpriseKeyHash: keyHash,
          header,
          diffKind: kind,
          classification,
          matchedRuleId: rule?.id ?? null,
          baselineType: valueTypeTag(bVal),
          candidateType: valueTypeTag(cVal),
          baselineValueHash: sha256Hex(bSerialized).slice(0, 12),
          candidateValueHash: sha256Hex(cSerialized).slice(0, 12),
          baselineValue: unwrapCellForDetail(bVal),
          candidateValue: unwrapCellForDetail(cVal),
        })
      }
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
    && (ignoreRowOrder || rowOrder.exactMatch)
    && onlyInBaseline.length === 0
    && onlyInCandidate.length === 0
    && bothSidesMissing.length === 0
    && unexpectedShared.length === 0
    && unexpectedInBaseline.length === 0
    && unexpectedInCandidate.length === 0
    && newRegressionDuplicateCount === 0
    && newRegressionDiffCount === 0

  const summaryCore = {
    passed,
    headerOrder,
    rowOrder,
    enterpriseSet: {
      baselineRowCount: baseline.rows.length,
      candidateRowCount: candidate.rows.length,
      baselineUniqueKeys: bKeys.length,
      candidateUniqueKeys: cKeys.length,
      onlyInBaselineCount: onlyInBaseline.length,
      onlyInCandidateCount: onlyInCandidate.length,
      bothSidesMissingCount: bothSidesMissing.length,
      unexpectedSharedCount: unexpectedShared.length,
      unexpectedInBaselineCount: unexpectedInBaseline.length,
      unexpectedInCandidateCount: unexpectedInCandidate.length,
      onlyInBaselineKeyHashes: onlyInBaseline.slice(0, maxSummarySamples).map(hashKey),
      onlyInCandidateKeyHashes: onlyInCandidate.slice(0, maxSummarySamples).map(hashKey),
      bothSidesMissingKeyHashes: bothSidesMissing.slice(0, maxSummarySamples).map(hashKey),
      unexpectedSharedKeyHashes: unexpectedShared.slice(0, maxSummarySamples).map(hashKey),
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
