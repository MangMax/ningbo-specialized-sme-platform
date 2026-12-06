import { join, resolve } from 'node:path'
import { defaultKeyHasher } from '@better-auth/api-key'
import { hashPassword } from 'better-auth/crypto'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { AUTH_API_KEY_PRESETS } from '../../layers/core/server/utils/auth-contract'
import { postgresRuntimeFixture } from './postgres-fixture.mjs'
import { spawnOwnedChild, reserveLoopbackPort, waitForHttp, stopOwnedChild, withTestAuthSecret } from './owned-process.mjs'

const SYNTHETIC_ADMIN_ID = 'fixture-admin-u1'
const SYNTHETIC_ADMIN_EMAIL = 'fixture-admin@example.com'
const SYNTHETIC_ADMIN_PASSWORD = 'FixtureAdminPass#2026'
const SYNTHETIC_KEY_ID = 'fixture-admin-k1'

type Launch = (context: { cwd: string; port: number }) => {
  args: string[]
  env?: NodeJS.ProcessEnv
}

export function nativeAppAdapter({ dir, token, launch }: { dir: string; token: string; launch?: Launch }) {
  let generation = 0
  const exportsDir = () => join(dir, `exports-${generation}`)
  let pool: pg.Pool | undefined
  let db: NodePgDatabase | undefined
  let baseUrl = ''
  let caseDatabase: string | undefined
  let postgresUrl: string | undefined
  let processId: number | undefined
  let output = ''
  let stop: (() => Promise<void>) | undefined
  let postgres: Awaited<ReturnType<typeof postgresRuntimeFixture>> | undefined
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` }
  const url = (path: string) => baseUrl + path
  const request = (path: string, init?: RequestInit) => fetch(url(path), { headers, ...init })

  async function prepare() {
    if (pool) return
    postgres ??= await postgresRuntimeFixture({ dir })
    const connection = new URL(postgres.url)
    if (generation > 0) {
      caseDatabase = 'app_case_' + generation
      postgres.psql(['-c', 'CREATE DATABASE ' + caseDatabase + ' TEMPLATE postgres'])
      connection.pathname = '/' + caseDatabase
    }
    postgresUrl = connection.href
    pool = new pg.Pool({ connectionString: postgresUrl, options: '-c search_path=business,public' })
    db = drizzle(pool)
    if (token) {
      const passwordHash = await hashPassword(SYNTHETIC_ADMIN_PASSWORD)
      const keyHash = await defaultKeyHasher(token)
      const permissions = JSON.stringify(AUTH_API_KEY_PRESETS.rest_automation.permissions)
      await pool.query(
        `INSERT INTO business.auth_user (id, name, email, email_verified, created_at, updated_at, role, banned)
         VALUES ($1, 'Fixture Admin', $2, true, now(), now(), 'admin', false)
         ON CONFLICT (id) DO NOTHING`,
        [SYNTHETIC_ADMIN_ID, SYNTHETIC_ADMIN_EMAIL],
      )
      await pool.query(
        `INSERT INTO business.auth_account (id, account_id, provider_id, user_id, password, created_at, updated_at)
         VALUES ('fixture-admin-a1', $1, 'credential', $1, $2, now(), now())
         ON CONFLICT (id) DO NOTHING`,
        [SYNTHETIC_ADMIN_ID, passwordHash],
      )
      await pool.query(
        `INSERT INTO business.auth_api_key (
           id, config_id, name, start, reference_id, prefix, key,
           enabled, rate_limit_enabled, rate_limit_time_window, rate_limit_max, request_count,
           created_at, updated_at, permissions
         )
         VALUES ($1, 'default', 'fixture-rest-automation', $2, $3, 'nbrest_', $4, true, false, 60000, 60000, 0, now(), now(), $5)
         ON CONFLICT (id) DO UPDATE SET key = EXCLUDED.key, enabled = true, permissions = EXCLUDED.permissions`,
        [SYNTHETIC_KEY_ID, token.slice(0, 6), SYNTHETIC_ADMIN_ID, keyHash, permissions],
      )
    }
  }

  async function stopRuntime(keepTemplate = false) {
    try {
      await stop?.()
    } finally {
      stop = undefined
      await pool?.end()
      pool = undefined
      db = undefined
      if (keepTemplate && caseDatabase) {
        postgres?.psql(['-c', 'DROP DATABASE ' + caseDatabase])
      } else {
        postgres?.close()
        postgres = undefined
      }
      caseDatabase = undefined
      postgresUrl = undefined
    }
  }

  async function start() {
    if (stop) throw new Error('Native app already started')
    const cwd = resolve(import.meta.dirname, '../..')
    const port = await reserveLoopbackPort()
    if (port === 3480 || port === 3481) throw new Error('Reserved business port refused')
    const command = launch?.({ cwd, port }) ?? { args: [join(cwd, '.output/server/index.mjs')], env: { NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port) } }
    const externalUrl = command.env?.NUXT_POSTGRES_DIRECTORY_URL
    output = ''
    try {
      if (!externalUrl) await prepare()
      const child = spawnOwnedChild(process.execPath, command.args, {
        cwd, stdio: ['ignore', 'pipe', 'pipe'],
        env: withTestAuthSecret(process.env, {
          NUXT_PUBLIC_SITE_URL: `http://127.0.0.1:${port}`,
          NUXT_BUILD_DIR: join(dir, 'build'), NUXT_DB_READONLY: '0',
          NUXT_ROSTER_EXPORT_DIR: exportsDir(),
          NUXT_API_TOKEN: token, NUXT_FILES_DIR: join(dir, 'files'), NUXT_INCOMING_DIR: join(dir, 'incoming'),
          ...command.env,
          ...(!externalUrl && postgres ? { ...postgres.env, NUXT_POSTGRES_DIRECTORY_URL: postgresUrl, NUXT_POSTGRES_LOG_URL: postgresUrl } : {
            NUXT_POSTGRES_DIRECTORY_URL: externalUrl,
            NUXT_POSTGRES_LOG_URL: command.env?.NUXT_POSTGRES_LOG_URL || externalUrl,
            NUXT_POSTGRES_LOG_SCHEMA: command.env?.NUXT_POSTGRES_LOG_SCHEMA || 'runtime_logs',
          }),
        }),
      })
      processId = child.pid
      for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { output = (output + data).slice(-12000) })
      baseUrl = `http://127.0.0.1:${port}`
      stop = () => stopOwnedChild(child)
      await waitForHttp(url(externalUrl ? '/api/jobs/kinds' : '/api/health'), { timeoutMs: 60000, child })
      if (externalUrl) postgresUrl = externalUrl
    } catch (error) {
      await stopRuntime()
      throw new Error(String(error) + '\n' + output, { cause: error })
    }
  }

  async function terminal(id: string) {
    const deadline = Date.now() + 30000
    while (Date.now() < deadline) {
      // Job progress is public; deliberately do not attach export credentials.
      const response = await fetch(url('/api/jobs/' + id))
      if (response.status !== 200) throw new Error('Job progress HTTP ' + response.status)
      const job = await response.json()
      if (['done', 'failed', 'cancelled'].includes(job.state)) return job
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    throw new Error('job did not finish: ' + id)
  }

  async function download(path: string) {
    const response = await request(path)
    return { response, bytes: Buffer.from(await response.arrayBuffer()) }
  }

  async function signInAdmin() {
    const res = await fetch(url('/api/auth/sign-in/email'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: baseUrl },
      body: JSON.stringify({ email: SYNTHETIC_ADMIN_EMAIL, password: SYNTHETIC_ADMIN_PASSWORD }),
    })
    if (res.status !== 200) throw new Error(`Fixture admin sign-in failed: HTTP ${res.status}`)
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : []
    const cookie = setCookies.map(c => c.split(';', 1)[0]!).join('; ')
    return {
      cookie,
      headers: {
        cookie,
        origin: baseUrl,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
      },
    }
  }

  return {
    get processId() { return processId },
    get output() { return output },
    get db() {
      if (!db) throw new Error('Prepare the native app fixture before accessing its database')
      return db
    },
    get postgresUrl() { return postgresUrl },
    psql(args: string[]) {
      if (!postgres) throw new Error('Prepare the native app fixture before running psql')
      return postgres.psql(caseDatabase ? ['-d', caseDatabase, ...args] : args)
    },
    get exportsDir() { return exportsDir() },
    headers, url, request, prepare, start, terminal, download, signInAdmin,
    async resetBusiness() {
      await stopRuntime(true)
      generation++
    },
    close: () => stopRuntime(),
  }
}
