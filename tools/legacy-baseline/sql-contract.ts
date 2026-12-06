import { readFileSync } from 'node:fs'
import { sha256Hex } from './privacy-guard.ts'

export interface LegacySqlColumn {
  ordinal: number
  sourceExpr: string
  tableAlias: string | null
  columnName: string
  headerAlias: string
  commentedOut: boolean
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

const SELECT_LINE_RE = /^\s*(#\s*)?([a-zA-Z0-9_]+)\.(?:`([^`]+)`|([a-zA-Z0-9_]+))\s+AS\s+`([^`]+)`\s*,?\s*$/

export function parseLegacyExportSql(sqlText: string, statisticalYear = 2026): LegacySqlContract {
  const activeColumns: LegacySqlColumn[] = []
  const commentedColumns: LegacySqlColumn[] = []

  const lines = sqlText.split(/\r?\n/)
  let inSelect = false
  let activeOrdinal = 0
  let commentedOrdinal = 0

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (/^SELECT\b/i.test(trimmed)) {
      inSelect = true
      continue
    }
    if (inSelect && /^FROM\b/i.test(trimmed)) {
      inSelect = false
      continue
    }
    if (!inSelect) continue

    const match = SELECT_LINE_RE.exec(rawLine)
    if (!match) continue

    const isCommented = Boolean(match[1])
    const tableAlias = match[2] ?? null
    const columnName = match[3] ?? match[4] ?? ''
    const headerAlias = match[5] ?? ''
    const sourceExpr = tableAlias ? `${tableAlias}.${columnName}` : columnName

    if (isCommented) {
      commentedOrdinal += 1
      commentedColumns.push({
        ordinal: commentedOrdinal,
        sourceExpr,
        tableAlias,
        columnName,
        headerAlias,
        commentedOut: true,
      })
    } else {
      activeOrdinal += 1
      activeColumns.push({
        ordinal: activeOrdinal,
        sourceExpr,
        tableAlias,
        columnName,
        headerAlias,
        commentedOut: false,
      })
    }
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
