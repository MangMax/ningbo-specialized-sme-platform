import { getTableColumns, getTableName, isNotNull, isTable } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { validateRuntimeMode } from '../db/runtime-mode'
import { appManifests } from '../lib/installed-manifests'
import { postgresLogTables } from '../db/postgresql/log-tables'
import { usePostgresDirectoryDb, closePostgresDirectoryDb } from '../db/postgresql/client'
import { usePostgresAuthDb, closePostgresAuthDb } from '../db/postgresql/auth-client'
import * as authTables from '../db/postgresql/auth-tables'
import * as credentialTables from '../db/postgresql/credential-tables'
import * as enterpriseSourceTables from '../db/postgresql/enterprise-source-tables'
import * as enterpriseTables from '../db/postgresql/enterprise-tables'
import * as fileTables from '../db/postgresql/file-tables'
import * as importTables from '../db/postgresql/import-tables'
import * as indicatorTables from '../db/postgresql/indicator-tables'
import * as jobTables from '../db/postgresql/job-tables'
import * as leadTables from '../db/postgresql/lead-tables'
import * as ledgerTables from '../db/postgresql/ledger-tables'
import * as officialEvidenceTables from '../db/postgresql/official-evidence-tables'
import * as platformQueryScopeTables from '../db/postgresql/platform-query-scope-tables'
import * as platformTables from '../db/postgresql/platform-tables'
import * as qualificationTables from '../db/postgresql/qualification-tables'
import * as rosterFileTables from '../db/postgresql/roster-file-tables'
import * as rosterSelectionTables from '../db/postgresql/roster-selection-tables'
import * as titleTables from '../db/postgresql/title-table'
import * as segment from '../layers/sme-roster/lib/platform/postgres-batch-segment-table'
import * as cultivation from '../layers/cultivation/server/tables'
import * as history from '../layers/enterprise-history/server/utils/tables'
import owners from './shared-schema-table-owners.json'

const layerTables = { 'sme-roster': segment, cultivation, 'enterprise-history': history }
const logSchema = process.env.NUXT_POSTGRES_LOG_SCHEMA || 'runtime_logs'
const logTables = Object.values(postgresLogTables(logSchema))
const declarations = [
  authTables, credentialTables, enterpriseSourceTables, enterpriseTables,
  fileTables, importTables, indicatorTables, jobTables, leadTables, ledgerTables,
  officialEvidenceTables, platformQueryScopeTables, platformTables, qualificationTables,
  rosterFileTables, rosterSelectionTables, titleTables,
]
const shared = new Map([...declarations.flatMap(Object.values).filter(isTable), ...logTables]
  .map(table => [getTableName(table), table]))

let checking = 'configuration'
let logDb

async function run() {
  validateRuntimeMode()
  const silent = { logQuery() {} }
  const directory = usePostgresDirectoryDb(silent)
  const auth = usePostgresAuthDb(silent)
  logDb = drizzle({ connection: {
    connectionString: process.env.NUXT_POSTGRES_LOG_URL ?? process.env.NUXT_POSTGRES_DIRECTORY_URL,
    connectionTimeoutMillis: 5000, statement_timeout: 5000,
  } })
  const probes = new Map([[directory, []], [auth, []], [logDb, []]])
  for (const { id } of appManifests) {
    checking = id
    const local = Object.values(layerTables[id] ?? {}).filter(isTable)
    const names = [...(owners[id] ?? []), ...local.map(getTableName)]
    if (!names.length) throw new Error('No preflight coverage')
    for (const name of names) {
      checking = id + ' ' + name
      const table = shared.get(name) ?? local.find(item => getTableName(item) === name)
      if (!table) throw new Error('Missing table declaration')
      const db = logTables.includes(table) ? logDb : name.startsWith('auth_') ? auth : directory
      probes.get(db).push({ id, name, table })
    }
  }

  for (const [db, tables] of probes) {
    const schema = db === logDb ? logSchema : 'business'
    checking = db === logDb ? 'logs' : db === auth ? 'auth' : 'directory'
    await db.transaction(async tx => {
      for (const { id, name, table } of tables) {
        checking = id + ' ' + schema + '.' + name
        const fields = Object.entries(getTableColumns(table)).map(([key, column]) => [key, isNotNull(column)])
        await tx.select(Object.fromEntries(fields)).from(table).limit(1)
      }
    }, { accessMode: 'read only' })
  }
  console.log('PostgreSQL preflight OK', appManifests.map(module => module.id).join(', '))
}

run().catch(error => {
  const cause = error.cause ?? error
  const reason = cause.code === '42703' ? cause.message : cause.code ?? 'check failed'
  console.error('PostgreSQL preflight failed', checking, reason)
  process.exitCode = 1
}).finally(async () => {
  await Promise.all([closePostgresDirectoryDb(), closePostgresAuthDb(), logDb?.$client.end()])
})
