import { readFileSync } from 'node:fs'
import { sha256Hex } from './privacy-guard.ts'

export interface LegacySqlColumn {
  ordinal: number
  sourceExpr: string
  tableAlias: string | null
  columnName: string
  headerAlias: string
  commentedOut: boolean
  isExpression: boolean
}

export interface LegacySqlContract {
  sqlSha256: string
  activeColumns: LegacySqlColumn[]
  commentedColumns: LegacySqlColumn[]
  activeHeaders: string[]
  hasOutermostOrderBy: boolean
  explicitRawJoinedSortKey: readonly string[]
  explicitCanonicalEnterpriseSortKey: readonly string[]
  statisticalYear: number
  windowYears: readonly number[]
}

const SIMPLE_QUALIFIED_AS_RE = /^([a-zA-Z0-9_]+)\.(?:`([^`]+)`|([a-zA-Z0-9_]+))\s+AS\s+(?:`([^`]+)`|"([^"]+)"|'([^']+)'|([^\s,]+))$/i
const TRAILING_AS_RE = /^([\s\S]+?)\s+AS\s+(?:`([^`]+)`|"([^"]+)"|'([^']+)'|([^\s,]+))$/i
const COMMENTED_PROJECTION_RE = /^\s*(?:#|--)\s*(.+?)\s*,?\s*$/

function parseProjectionItem(rawItem: string, ordinal: number, commentedOut: boolean): LegacySqlColumn {
  const item = rawItem.trim().replace(/,\s*$/, '').trim()
  const simpleMatch = SIMPLE_QUALIFIED_AS_RE.exec(item)
  if (simpleMatch) {
    const tableAlias = simpleMatch[1]!
    const columnName = simpleMatch[2] ?? simpleMatch[3] ?? ''
    const headerAlias = simpleMatch[4] ?? simpleMatch[5] ?? simpleMatch[6] ?? simpleMatch[7] ?? ''
    return {
      ordinal,
      sourceExpr: `${tableAlias}.${columnName}`,
      tableAlias,
      columnName,
      headerAlias,
      commentedOut,
      isExpression: false,
    }
  }

  const trailingAsMatch = TRAILING_AS_RE.exec(item)
  if (trailingAsMatch) {
    const expr = trailingAsMatch[1]!.replace(/\s+/g, ' ').trim()
    const headerAlias = trailingAsMatch[2] ?? trailingAsMatch[3] ?? trailingAsMatch[4] ?? trailingAsMatch[5] ?? expr
    return {
      ordinal,
      sourceExpr: expr,
      tableAlias: null,
      columnName: '',
      headerAlias,
      commentedOut,
      isExpression: true,
    }
  }

  const normalized = item.replace(/\s+/g, ' ').trim()
  return {
    ordinal,
    sourceExpr: normalized,
    tableAlias: null,
    columnName: '',
    headerAlias: normalized,
    commentedOut,
    isExpression: true,
  }
}

function isIdentChar(ch: string): boolean {
  return /[a-zA-Z0-9_$]/.test(ch)
}

function extractOuterSelectSlice(sql: string): string {
  let depth = 0
  let selectEnd = -1
  let fromStart = -1

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]!
    const next = sql[i + 1] ?? ''

    // Single/double/backtick quoted strings
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch
      i += 1
      while (i < sql.length) {
        if (sql[i] === '\\' && quote !== '`') {
          i += 2
          continue
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2
            continue
          }
          break
        }
        i += 1
      }
      continue
    }

    // Block comment /* ... */
    if (ch === '/' && next === '*') {
      const closeIdx = sql.indexOf('*/', i + 2)
      i = closeIdx === -1 ? sql.length : closeIdx + 1
      continue
    }

    // Line comments # or --
    if (ch === '#' || (ch === '-' && next === '-')) {
      const nlIdx = sql.indexOf('\n', i)
      i = nlIdx === -1 ? sql.length : nlIdx
      continue
    }

    if (ch === '(') {
      depth += 1
      continue
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1)
      continue
    }

    if (depth === 0 && isIdentChar(ch)) {
      const prev = i > 0 ? sql[i - 1]! : ''
      if (!isIdentChar(prev)) {
        let j = i
        while (j < sql.length && isIdentChar(sql[j]!)) j += 1
        const word = sql.slice(i, j).toUpperCase()
        if (selectEnd === -1 && word === 'SELECT') {
          selectEnd = j
        } else if (selectEnd !== -1 && word === 'FROM') {
          fromStart = i
          break
        }
        i = j - 1
      }
    }
  }

  if (selectEnd === -1) return ''
  if (fromStart === -1) return sql.slice(selectEnd).replace(/;\s*$/, '')
  return sql.slice(selectEnd, fromStart)
}

function splitTopLevelSelectItems(selectSlice: string): string[] {
  const items: string[] = []
  let depth = 0
  let current = ''

  for (let i = 0; i < selectSlice.length; i += 1) {
    const ch = selectSlice[i]!
    const next = selectSlice[i + 1] ?? ''

    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch
      current += ch
      i += 1
      while (i < selectSlice.length) {
        const c = selectSlice[i]!
        current += c
        if (c === '\\' && quote !== '`' && i + 1 < selectSlice.length) {
          i += 1
          current += selectSlice[i]!
          i += 1
          continue
        }
        if (c === quote) {
          if (selectSlice[i + 1] === quote) {
            i += 1
            current += selectSlice[i]!
            i += 1
            continue
          }
          break
        }
        i += 1
      }
      continue
    }

    if (ch === '/' && next === '*') {
      const closeIdx = selectSlice.indexOf('*/', i + 2)
      i = closeIdx === -1 ? selectSlice.length : closeIdx + 1
      current += ' '
      continue
    }

    if (ch === '#' || (ch === '-' && next === '-')) {
      const nlIdx = selectSlice.indexOf('\n', i)
      i = nlIdx === -1 ? selectSlice.length : nlIdx
      current += ' '
      continue
    }

    if (ch === '(') {
      depth += 1
      current += ch
      continue
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1)
      current += ch
      continue
    }

    if (ch === ',' && depth === 0) {
      const trimmed = current.trim()
      if (trimmed.length > 0) items.push(trimmed)
      current = ''
      continue
    }

    current += ch
  }

  const tail = current.trim()
  if (tail.length > 0) items.push(tail)

  // Strip leading DISTINCT / ALL quantifier on first item if present
  if (items.length > 0) {
    items[0] = items[0]!.replace(/^(?:DISTINCT|ALL)\s+/i, '').trim()
  }

  return items.filter(item => item.length > 0)
}

export function parseLegacyExportSql(sqlText: string, statisticalYear = 2026): LegacySqlContract {
  const activeColumns: LegacySqlColumn[] = []
  const commentedColumns: LegacySqlColumn[] = []

  const selectSlice = extractOuterSelectSlice(sqlText)
  const rawItems = splitTopLevelSelectItems(selectSlice)
  rawItems.forEach((item, idx) => {
    activeColumns.push(parseProjectionItem(item, idx + 1, false))
  })

  // Parse commented-out projection lines inside the outermost SELECT ... FROM slice
  let commentedOrdinal = 0
  for (const rawLine of selectSlice.split(/\r?\n/)) {
    const commentMatch = COMMENTED_PROJECTION_RE.exec(rawLine)
    if (!commentMatch) continue
    const body = commentMatch[1]!.trim()
    if (!SIMPLE_QUALIFIED_AS_RE.test(body) && !TRAILING_AS_RE.test(body)) continue
    commentedOrdinal += 1
    commentedColumns.push(parseProjectionItem(body, commentedOrdinal, true))
  }

  // Check for outermost ORDER BY (outside parentheses)
  const stripped = stripCommentsAndParentheses(sqlText)
  const hasOutermostOrderBy = /\bORDER\s+BY\b/i.test(stripped)

  return {
    sqlSha256: sha256Hex(sqlText),
    activeColumns,
    commentedColumns,
    activeHeaders: activeColumns.map(col => col.headerAlias),
    hasOutermostOrderBy,
    explicitRawJoinedSortKey: ['ezs.id ASC', 'COALESCE(eci.id, 0) ASC'],
    explicitCanonicalEnterpriseSortKey: ['COALESCE(normalized_credit_code, "") ASC', 'ezs.id ASC'],
    statisticalYear,
    windowYears: [
      statisticalYear - 3,
      statisticalYear - 2,
      statisticalYear - 1,
      statisticalYear,
      statisticalYear + 1,
    ],
  }
}

export function loadLegacyExportSqlContract(sqlFilePath: string, statisticalYear = 2026): LegacySqlContract {
  const sqlText = readFileSync(sqlFilePath, 'utf8')
  return parseLegacyExportSql(sqlText, statisticalYear)
}

function stripCommentsAndParentheses(sql: string): string {
  const noLineComments = sql.replace(/(?:--|#)[^\r\n]*/g, '')
  let depth = 0
  let out = ''
  for (const ch of noLineComments) {
    if (ch === '(') {
      depth += 1
      continue
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (depth === 0) out += ch
  }
  return out
}
