import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

export interface DbxQueryResult {
  columns: string[]
  columnTypes: string[]
  rows: unknown[][]
  truncated: boolean
  hasMore: boolean
}

export interface DbxClientOptions {
  binPath?: string
  connectionName?: string
  database?: string
}

const READ_ONLY_PREFIX = /^(?:SELECT|SHOW|DESC|DESCRIBE|EXPLAIN|WITH)\b/i
const FORBIDDEN_WRITE = /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|REPLACE|GRANT|REVOKE|LOCK\s+TABLES|INTO\s+OUTFILE|FOR\s+UPDATE)\b/i

export function assertReadOnlySql(sql: string): void {
  const trimmed = sql.trim()
  if (!READ_ONLY_PREFIX.test(trimmed)) {
    throw new Error(`Read-only guard rejected non-query SQL statement`)
  }
  if (trimmed.includes(';')) {
    throw new Error(`Read-only guard rejected multi-statement SQL`)
  }
  if (FORBIDDEN_WRITE.test(trimmed)) {
    throw new Error(`Read-only guard rejected potentially mutating SQL`)
  }
}

export class DbxReadOnlyClient {
  private readonly binPath: string
  private readonly connectionName: string
  private readonly database: string
  private proc: ChildProcessWithoutNullStreams | null = null
  private stdoutDecoder = new StringDecoder('utf8')
  private buffer = ''
  private nextId = 1
  private readonly pending = new Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>()

  constructor(options: DbxClientOptions = {}) {
    this.binPath = options.binPath ?? process.env.DBX_MCP_BIN ?? join(homedir(), '.dbx', 'bin', 'dbx-mcp')
    this.connectionName = options.connectionName ?? 'local'
    this.database = options.database ?? 'nb_zjtx'
  }

  private drainStdoutBuffer(flush = false): void {
    if (flush) {
      this.buffer += this.stdoutDecoder.end()
    }
    for (;;) {
      const idx = this.buffer.indexOf('\n')
      if (idx < 0) break
      const line = this.buffer.slice(0, idx).trim()
      this.buffer = this.buffer.slice(idx + 1)
      this.handleStdoutLine(line)
    }
    if (flush) {
      const tail = this.buffer.trim()
      this.buffer = ''
      if (tail) this.handleStdoutLine(tail)
    }
  }

  private handleStdoutLine(line: string): void {
    if (!line) return
    let msg: any
    try {
      msg = JSON.parse(line)
    } catch (err) {
      const parseErr = new Error(`dbx-mcp returned malformed JSON line: ${err instanceof Error ? err.message : String(err)}`)
      for (const [, entry] of this.pending) {
        entry.reject(parseErr)
      }
      this.pending.clear()
      return
    }
    if (msg.id && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id)!
      this.pending.delete(msg.id)
      if (msg.error) entry.reject(new Error(`dbx-mcp error: ${msg.error.message ?? JSON.stringify(msg.error)}`))
      else entry.resolve(msg.result)
    }
  }

  async connect(): Promise<void> {
    if (this.proc) return
    this.stdoutDecoder = new StringDecoder('utf8')
    this.buffer = ''
    const proc = spawn(this.binPath, [], { stdio: ['pipe', 'pipe', 'pipe'] })
    this.proc = proc

    proc.stdout.on('data', (chunk: Buffer) => {
      this.buffer += this.stdoutDecoder.write(chunk)
      this.drainStdoutBuffer(false)
    })

    proc.stdout.on('end', () => {
      this.drainStdoutBuffer(true)
    })

    proc.on('exit', (code) => {
      this.drainStdoutBuffer(true)
      for (const [, entry] of this.pending) {
        entry.reject(new Error(`dbx-mcp exited unexpectedly with code ${code}`))
      }
      this.pending.clear()
      this.proc = null
    })

    await this.rpc('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'legacy-baseline-tool', version: '1.0.0' },
    })
  }

  private rpc(method: string, params: Record<string, unknown>): Promise<any> {
    if (!this.proc) return Promise.reject(new Error('DbxReadOnlyClient is not connected'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.proc!.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  async query(sql: string, maxRows = 1000): Promise<DbxQueryResult> {
    assertReadOnlySql(sql)
    await this.connect()
    const result = await this.rpc('tools/call', {
      name: 'dbx_query',
      arguments: {
        connection_name: this.connectionName,
        database: this.database,
        sql,
        max_rows: Math.min(Math.max(1, maxRows), 1000),
      },
    })
    if (result?.isError) {
      throw new Error(`dbx_query failed: ${result?.content?.[0]?.text ?? 'unknown error'}`)
    }
    const payload = result?.structuredContent?.result
    if (!payload) {
      throw new Error('dbx_query returned no structuredContent.result')
    }
    return {
      columns: payload.columns ?? [],
      columnTypes: payload.column_types ?? [],
      rows: payload.rows ?? [],
      truncated: Boolean(payload.truncated),
      hasMore: Boolean(payload.has_more),
    }
  }

  async queryObjects<T extends Record<string, unknown> = Record<string, unknown>>(sql: string, maxRows = 1000): Promise<T[]> {
    const res = await this.query(sql, maxRows)
    return res.rows.map((row) => {
      const obj: Record<string, unknown> = {}
      for (let i = 0; i < res.columns.length; i += 1) {
        obj[res.columns[i]!] = row[i] ?? null
      }
      return obj as T
    })
  }

  /**
   * Keyset-paginated read of a table ordered by an integer primary key `id`.
   */
  async readTableById<T extends Record<string, unknown> = Record<string, unknown>>(
    tableName: string,
    columns: string[] | '*' = '*',
    pageSize = 1000,
  ): Promise<T[]> {
    if (!/^[a-zA-Z0-9_]+$/.test(tableName)) {
      throw new Error(`Invalid table name: ${tableName}`)
    }
    const colExpr = columns === '*'
      ? '*'
      : columns.map((c) => {
          if (!/^[a-zA-Z0-9_&]+$/.test(c)) throw new Error(`Invalid column name: ${c}`)
          return `\`${c}\``
        }).join(', ')
    const all: T[] = []
    let lastId = -1
    const limit = Math.min(Math.max(1, pageSize), 1000)
    for (;;) {
      const sql = `SELECT ${colExpr} FROM \`${tableName}\` WHERE id > ${lastId} ORDER BY id ASC LIMIT ${limit}`
      const batch = await this.queryObjects<T>(sql, limit)
      if (batch.length === 0) break
      all.push(...batch)
      const tailId = Number(batch[batch.length - 1]!.id)
      if (!Number.isFinite(tailId) || tailId <= lastId) {
        throw new Error(`Non-monotonic id during keyset pagination on ${tableName}: ${tailId}`)
      }
      lastId = tailId
      if (batch.length < limit) break
    }
    return all
  }

  async close(): Promise<void> {
    if (!this.proc) return
    const proc = this.proc
    this.proc = null
    proc.kill()
  }
}
