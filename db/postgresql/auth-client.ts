import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { eq, type Logger } from 'drizzle-orm'
import { createDrizzleLogger } from '../../layers/core/lib/logging/drizzle'
import { authDrizzleSchema, type AuthDrizzleSchema } from './auth-tables'
import { settings } from './system-catalog'

let runtime: {
  url: string
  pool: pg.Pool
  db: ReturnType<typeof drizzle<AuthDrizzleSchema>>
} | undefined

async function requirePostgres19(client: pg.ClientBase) {
  const [server] = await drizzle(client as pg.Client)
    .select({ version: settings.setting })
    .from(settings)
    .where(eq(settings.name, 'server_version_num'))
  if (Math.floor(Number(server?.version) / 10000) !== 19) throw new Error('PostgreSQL 19 required')
}

export function resolvePostgresAuthUrl(): string {
  const connectionString = process.env.NUXT_POSTGRES_AUTH_URL || process.env.NUXT_POSTGRES_DIRECTORY_URL
  if (!connectionString) throw new Error('NUXT_POSTGRES_AUTH_URL or NUXT_POSTGRES_DIRECTORY_URL is required')
  return connectionString
}

/**
 * Dedicated read-write PostgreSQL pool for Better Auth tables (`business.auth_*`).
 * Always forces `default_transaction_read_only=off` so admin login, sliding session
 * renewal, logout/revocation, and API key rate-limit counters keep working even when
 * the business pool runs with `NUXT_DB_READONLY=1`.
 */
export function usePostgresAuthDb(logger?: Logger) {
  const connectionString = resolvePostgresAuthUrl()
  if (runtime && runtime.url !== connectionString) {
    const stalePool = runtime.pool
    runtime = undefined
    void stalePool.end()
  }
  if (!runtime) {
    const url = new URL(connectionString)
    url.searchParams.delete('options')
    const pool = new pg.Pool({
      connectionString: url.href,
      connectionTimeoutMillis: 5000,
      onConnect: requirePostgres19,
      options: '-c search_path=business,public -c default_transaction_read_only=off',
    })
    pool.on('error', error => console.error('PostgreSQL auth connection lost', error.name))
    runtime = {
      url: connectionString,
      pool,
      db: drizzle<AuthDrizzleSchema>({
        client: pool,
        schema: authDrizzleSchema,
        logger: createDrizzleLogger({ connection: 'auth' }),
      }),
    }
  }
  return logger ? drizzle<AuthDrizzleSchema>({ client: runtime.pool, schema: authDrizzleSchema, logger }) : runtime.db
}

export async function closePostgresAuthDb() {
  const connection = runtime?.pool
  runtime = undefined
  await connection?.end()
}
