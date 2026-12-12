import { readFile } from 'node:fs/promises'
import { createConnection, type RowDataPacket } from 'mysql2/promise'

export interface LegacyEnterpriseRow {
  credit_code: string | null
  enterprise_name: string | null
  county: string | null
  region: string | null
  industry_code: string | null
  registered_place: string | null
}

export function legacyEnterpriseSourceConfigured() {
  return Boolean(process.env.LEGACY_ENTERPRISE_MYSQL_USER
    && (process.env.LEGACY_ENTERPRISE_MYSQL_SOCKET
      || (process.env.LEGACY_ENTERPRISE_MYSQL_HOST && process.env.LEGACY_ENTERPRISE_MYSQL_CA_FILE)))
}

type SourceQuery = <T>(sql: string) => Promise<T[]>

export async function withLegacyEnterpriseSource<R>(signal: AbortSignal, read: (query: SourceQuery) => Promise<R>) {
  const socketPath = process.env.LEGACY_ENTERPRISE_MYSQL_SOCKET
  const caFile = process.env.LEGACY_ENTERPRISE_MYSQL_CA_FILE
  const ssl = socketPath || !caFile ? undefined : {
    ca: await readFile(caFile, 'utf8'),
    rejectUnauthorized: true,
    verifyIdentity: true,
  }
  signal.throwIfAborted()
  const connection = await createConnection({
    socketPath,
    ssl,
    host: process.env.LEGACY_ENTERPRISE_MYSQL_HOST,
    port: Number(process.env.LEGACY_ENTERPRISE_MYSQL_PORT || 3306),
    user: process.env.LEGACY_ENTERPRISE_MYSQL_USER,
    password: process.env.LEGACY_ENTERPRISE_MYSQL_PASSWORD,
    database: 'nb_zjtx',
    charset: 'utf8mb4',
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    connectTimeout: 5000,
    multipleStatements: false,
  })
  const abort = () => connection.destroy()
  signal.addEventListener('abort', abort, { once: true })
  try {
    signal.throwIfAborted()
    // Drizzle 0.45 joins MySQL snapshot and access mode without the required comma.
    // Set isolation on this connection and start one read-only snapshot for the whole pull.
    await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
    await connection.query('START TRANSACTION READ ONLY, WITH CONSISTENT SNAPSHOT')
    return await read(async <T>(sql: string) => {
      signal.throwIfAborted()
      const [rows] = await connection.query<(T & RowDataPacket)[]>({ sql, timeout: 30_000 })
      return rows
    })
  } finally {
    signal.removeEventListener('abort', abort)
    connection.destroy()
  }
}

export function readLegacyEnterpriseSource(signal: AbortSignal) {
  return withLegacyEnterpriseSource(signal, query =>
    query<LegacyEnterpriseRow>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */ credit_code, enterprise_name, county,
      region, industry_code, registered_place FROM enterprise_zjtx_summary ORDER BY id`))
}
