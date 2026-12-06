import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildBaselineSummary,
  collectFrozenSnapshotFromDbx,
  compareSnapshotsForRevisionMatch,
  evaluateLegacyExportRows,
  executeLegacySqlReferenceFromDbx,
  type FrozenLegacySnapshot,
} from './baseline.ts'
import { DbxReadOnlyClient } from './dbx-client.ts'
import { auditFieldCatalog } from './field-audit.ts'
import {
  reconcileLegacyIdentityAndLeadLists,
  type CoreEnterpriseAliasRecord,
  type CoreEnterpriseMergeRecord,
  type CoreEnterpriseRecord,
  type LeadListRowRef,
  type LeadListSourceRef,
  type LeadListVersionRef,
  type LegacyCluePoolIdentityRow,
  type LegacySourceIdentityRow,
} from './identity-reconcile.ts'
import { assertOffGitInputPath, assertOffGitOutputPath } from './privacy-guard.ts'
import { reconcileExportDatasets, type ExportTableDataset, type KnownLegacyRule } from './reconcile.ts'
import { loadLegacyExportSqlContract } from './sql-contract.ts'

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))

const COMMAND_SPECS: Record<string, { valueFlags: Set<string>, boolFlags: Set<string> }> = {
  'help': { valueFlags: new Set(), boolFlags: new Set() },
  'snapshot': {
    valueFlags: new Set(['sql-file', 'connection', 'database', 'stat-year', 'snapshot', 'out-snapshot', 'out-summary']),
    boolFlags: new Set(['verify-against-dbx', 'no-clue-pool']),
  },
  'sql-reference': {
    valueFlags: new Set(['sql-file', 'connection', 'database', 'page-size', 'out-reference', 'out-summary']),
    boolFlags: new Set(),
  },
  'export-candidate': {
    valueFlags: new Set(['snapshot', 'sql-file', 'stat-year', 'mode', 'sort-by', 'out-candidate', 'out-expected-keys', 'out-summary']),
    boolFlags: new Set(),
  },
  'extract-core-ref': {
    valueFlags: new Set(['pg-host', 'pg-port', 'pg-database', 'pg-user', 'out-core-ref', 'out-summary']),
    boolFlags: new Set(),
  },
  'identity': {
    valueFlags: new Set(['snapshot', 'core-ref', 'out-detail', 'out-summary']),
    boolFlags: new Set(),
  },
  'field-audit': {
    valueFlags: new Set(['snapshot', 'sql-file', 'stat-year', 'out-summary']),
    boolFlags: new Set(),
  },
  'reconcile': {
    valueFlags: new Set([
      'reference',
      'candidate',
      'expected-keys',
      'snapshot',
      'known-legacy-rules',
      'numeric-tolerance',
      'out-detail',
      'out-summary',
    ]),
    boolFlags: new Set(['allow-eci-expansion', 'ignore-row-order', 'strict-numeric-format']),
  },
}

export function parseStrictArgs(argv: string[]): { command: string, flags: Map<string, string> } {
  const [command, ...rest] = argv
  if (!command || command === '--help' || command === '-h') {
    return { command: 'help', flags: new Map() }
  }
  const spec = COMMAND_SPECS[command]
  if (!spec) {
    throw new Error(`Unknown command: ${command}`)
  }

  const flags = new Map<string, string>()
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]!
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument for ${command}: ${token}`)
    }
    const key = token.slice(2)
    if (spec.boolFlags.has(key)) {
      flags.set(key, 'true')
      continue
    }
    if (spec.valueFlags.has(key)) {
      const next = rest[i + 1]
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Missing value for flag --${key}`)
      }
      flags.set(key, next)
      i += 1
      continue
    }
    throw new Error(`Unknown flag for ${command}: --${key}`)
  }
  return { command, flags }
}

function requireExistingFile(filePath: string, label: string, enforceOffGit = false): string {
  const resolved = enforceOffGit ? assertOffGitInputPath(filePath, REPO_ROOT) : resolve(filePath)
  if (!existsSync(resolved)) {
    throw new Error(`${label} file does not exist: ${resolved}`)
  }
  return resolved
}

function writeOffGitJson(path: string, data: unknown): string {
  const safePath = assertOffGitOutputPath(path, REPO_ROOT)
  mkdirSync(dirname(safePath), { recursive: true })
  writeFileSync(safePath, JSON.stringify(data, null, 2), 'utf8')
  return safePath
}

function writeOffGitDataset(path: string, dataset: ExportTableDataset & Record<string, unknown>): string {
  const safePath = assertOffGitOutputPath(path, REPO_ROOT)
  mkdirSync(dirname(safePath), { recursive: true })
  if (safePath.endsWith('.ndjson')) {
    const { rows, ...meta } = dataset
    const lines = [JSON.stringify({ __meta: true, ...meta })]
    for (const row of rows) {
      lines.push(JSON.stringify(row))
    }
    writeFileSync(safePath, `${lines.join('\n')}\n`, 'utf8')
  } else {
    writeFileSync(safePath, JSON.stringify(dataset), 'utf8')
  }
  return safePath
}

function readDatasetFile(filePath: string, label: string): ExportTableDataset {
  const safePath = requireExistingFile(filePath, label, true)
  const raw = readFileSync(safePath, 'utf8')
  if (safePath.endsWith('.ndjson')) {
    const lines = raw.split(/\r?\n/).filter(l => l.trim().length > 0)
    if (lines.length === 0) throw new Error(`${label} NDJSON file is empty: ${safePath}`)
    const first = JSON.parse(lines[0]!) as { __meta?: boolean, headers?: string[] }
    if (!first.__meta || !Array.isArray(first.headers)) {
      throw new Error(`${label} NDJSON file missing header metadata line: ${safePath}`)
    }
    const rows = lines.slice(1).map(l => JSON.parse(l) as ExportTableDataset['rows'][number])
    return { headers: first.headers, rows }
  }
  const parsed = JSON.parse(raw) as ExportTableDataset
  if (!Array.isArray(parsed.headers) || !Array.isArray(parsed.rows)) {
    throw new Error(`${label} JSON file must contain { headers, rows }: ${safePath}`)
  }
  return parsed
}

function runReadOnlyPsqlJson<T>(
  options: { host: string, port: string, database: string, user?: string },
  sql: string,
): T[] {
  const args = ['-X', '-t', '-A', '-h', options.host, '-p', options.port, '-d', options.database]
  if (options.user) args.push('-U', options.user)
  const wrapped = `SELECT COALESCE(json_agg(t), '[]'::json)::text FROM (${sql}) AS t;`
  args.push('-c', wrapped)
  const stdout = execFileSync('psql', args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    env: {
      ...process.env,
      PGOPTIONS: '-c default_transaction_read_only=on',
    },
  }).trim()
  return stdout ? JSON.parse(stdout) as T[] : []
}

async function main(): Promise<void> {
  const { command, flags } = parseStrictArgs(process.argv.slice(2))
  const statisticalYear = Number(flags.get('stat-year') ?? '2026')
  if (!Number.isInteger(statisticalYear)) {
    throw new Error(`Invalid --stat-year: ${flags.get('stat-year')}`)
  }

  if (command === 'snapshot') {
    const sqlFile = flags.get('sql-file')
    if (!sqlFile) throw new Error('--sql-file is required')
    const resolvedSql = requireExistingFile(sqlFile, '--sql-file', false)
    const connectionName = flags.get('connection') ?? 'local'
    const database = flags.get('database') ?? 'nb_zjtx'
    const includeCluePool = flags.get('no-clue-pool') !== 'true'
    const contract = loadLegacyExportSqlContract(resolvedSql, statisticalYear)

    const snapshotFile = flags.get('snapshot')
    let snapshot: FrozenLegacySnapshot
    if (snapshotFile) {
      const safeSnap = requireExistingFile(snapshotFile, '--snapshot', true)
      snapshot = JSON.parse(readFileSync(safeSnap, 'utf8')) as FrozenLegacySnapshot
    } else {
      const client = new DbxReadOnlyClient({ connectionName, database })
      try {
        snapshot = await collectFrozenSnapshotFromDbx(client, {
          connectionName,
          database,
          statisticalYear,
          includeCluePool,
        })
      } finally {
        await client.close()
      }
    }

    let revisionVerification: ReturnType<typeof compareSnapshotsForRevisionMatch> | undefined
    if (flags.get('verify-against-dbx') === 'true') {
      const client = new DbxReadOnlyClient({ connectionName, database })
      try {
        const fresh = await collectFrozenSnapshotFromDbx(client, {
          connectionName,
          database,
          statisticalYear,
          includeCluePool: snapshot.cluePoolRows !== undefined,
        })
        revisionVerification = compareSnapshotsForRevisionMatch(snapshot, fresh)
        if (!revisionVerification.consistent) {
          process.exitCode = 1
        }
      } finally {
        await client.close()
      }
    }

    const summary = {
      ...buildBaselineSummary(snapshot, contract),
      ...(revisionVerification ? { revisionVerification } : {}),
    }
    const outSnapshot = flags.get('out-snapshot')
    if (outSnapshot) {
      writeOffGitJson(outSnapshot, snapshot)
    }
    const outSummary = flags.get('out-summary')
    if (outSummary) {
      writeOffGitJson(outSummary, summary)
    }
    console.log(JSON.stringify(summary, null, 2))
    return
  }

  if (command === 'sql-reference') {
    const sqlFile = flags.get('sql-file')
    if (!sqlFile) throw new Error('--sql-file is required')
    const resolvedSql = requireExistingFile(sqlFile, '--sql-file', false)
    const sqlText = readFileSync(resolvedSql, 'utf8')
    const connectionName = flags.get('connection') ?? 'local'
    const database = flags.get('database') ?? 'nb_zjtx'
    const pageSize = Number(flags.get('page-size') ?? '750')

    const client = new DbxReadOnlyClient({ connectionName, database })
    let refDataset
    try {
      refDataset = await executeLegacySqlReferenceFromDbx(client, sqlText, {
        connectionName,
        database,
        pageSize,
      })
    } finally {
      await client.close()
    }

    const outRef = flags.get('out-reference')
    if (outRef) {
      writeOffGitDataset(outRef, refDataset)
    }
    const summary = {
      sourceKind: refDataset.sourceKind,
      sqlSha256: refDataset.sqlSha256,
      connectionName: refDataset.connectionName,
      database: refDataset.database,
      headerCount: refDataset.headers.length,
      headers: refDataset.headers,
      rowCount: refDataset.rows.length,
      resultSha256: refDataset.resultSha256,
    }
    const outSummary = flags.get('out-summary')
    if (outSummary) {
      writeOffGitJson(outSummary, summary)
    }
    console.log(JSON.stringify(summary, null, 2))
    return
  }

  if (command === 'export-candidate') {
    const snapshotFile = flags.get('snapshot')
    const sqlFile = flags.get('sql-file')
    if (!snapshotFile || !sqlFile) throw new Error('--snapshot and --sql-file are required')
    const safeSnap = requireExistingFile(snapshotFile, '--snapshot', true)
    const resolvedSql = requireExistingFile(sqlFile, '--sql-file', false)
    const mode = flags.get('mode') ?? 'one-per-row'
    if (mode !== 'one-per-row' && mode !== 'raw-joined') {
      throw new Error(`Unsupported --mode for export-candidate: ${mode}`)
    }
    const sortBy = (flags.get('sort-by') ?? 'raw_joined') as 'raw_joined' | 'canonical_key'
    if (sortBy !== 'raw_joined' && sortBy !== 'canonical_key') {
      throw new Error(`Unsupported --sort-by: ${sortBy}`)
    }

    const snapshot = JSON.parse(readFileSync(safeSnap, 'utf8')) as FrozenLegacySnapshot
    const contract = loadLegacyExportSqlContract(resolvedSql, statisticalYear)
    const rows = evaluateLegacyExportRows(snapshot, contract, {
      includeEciExpansion: mode === 'raw-joined',
      sortBy,
    })
    const dataset: ExportTableDataset & Record<string, unknown> = {
      sourceKind: `snapshot_${mode}`,
      sqlSha256: contract.sqlSha256,
      sortBy,
      headers: contract.activeHeaders,
      rows: rows.map(r => ({
        enterpriseKey: r.normalizedCreditCode ? `USCC:${r.normalizedCreditCode}` : `BLANK_EZS_ID:${r.ezsId}`,
        rowId: `${r.ezsId}:${r.eciId ?? 0}`,
        ezsId: r.ezsId,
        eciId: r.eciId,
        cells: r.cells,
      })),
    }

    const outCandidate = flags.get('out-candidate')
    if (outCandidate) {
      writeOffGitDataset(outCandidate, dataset)
    }
    const outExpectedKeys = flags.get('out-expected-keys')
    if (outExpectedKeys) {
      const expectedKeys = snapshot.summaryRows.map(r =>
        r.credit_code && String(r.credit_code).trim().length > 0
          ? `USCC:${String(r.credit_code).trim().toUpperCase()}`
          : `BLANK_EZS_ID:${Number(r.id)}`,
      )
      writeOffGitJson(outExpectedKeys, expectedKeys)
    }

    const summary = {
      sourceKind: dataset.sourceKind,
      sqlSha256: contract.sqlSha256,
      sortBy,
      headerCount: dataset.headers.length,
      rowCount: dataset.rows.length,
    }
    const outSummary = flags.get('out-summary')
    if (outSummary) {
      writeOffGitJson(outSummary, summary)
    }
    console.log(JSON.stringify(summary, null, 2))
    return
  }

  if (command === 'extract-core-ref') {
    const pgHost = flags.get('pg-host')
    const pgPort = flags.get('pg-port')
    const pgDatabase = flags.get('pg-database')
    const pgUser = flags.get('pg-user')
    const outCoreRef = flags.get('out-core-ref')
    if (!pgHost || !pgPort || !pgDatabase || !outCoreRef) {
      throw new Error('--pg-host, --pg-port, --pg-database, and --out-core-ref are required')
    }
    const conn = { host: pgHost, port: pgPort, database: pgDatabase, user: pgUser }

    const coreEnterprises = runReadOnlyPsqlJson<CoreEnterpriseRecord>(
      conn,
      `SELECT id::int AS id, uscc_norm AS "usccNorm", name, name_norm AS "nameNorm" FROM business.enterprise ORDER BY id ASC`,
    )
    const coreAliases = runReadOnlyPsqlJson<CoreEnterpriseAliasRecord>(
      conn,
      `SELECT id::int AS id, enterprise_id::int AS "enterpriseId", name, name_norm AS "nameNorm", verification_status AS "verificationStatus" FROM business.enterprise_alias ORDER BY id ASC`,
    )
    const coreMerges = runReadOnlyPsqlJson<CoreEnterpriseMergeRecord>(
      conn,
      `SELECT from_enterprise_id::int AS "fromEnterpriseId", into_enterprise_id::int AS "intoEnterpriseId" FROM business.enterprise_merge ORDER BY from_enterprise_id ASC`,
    )
    const leadListVersions = runReadOnlyPsqlJson<LeadListVersionRef>(
      conn,
      `SELECT id::int AS id, series, channel_code AS "channelCode", list_type_code AS "listTypeCode", acquired_on AS "acquiredOn" FROM business.lead_list_version ORDER BY id ASC`,
    )
    const leadListSources = runReadOnlyPsqlJson<LeadListSourceRef>(
      conn,
      `SELECT id::int AS id, version_id::int AS "versionId", file_id::int AS "fileId", source_label AS "sourceLabel" FROM business.lead_list_version_source ORDER BY id ASC`,
    )
    const leadListRows = runReadOnlyPsqlJson<LeadListRowRef>(
      conn,
      `SELECT id::int AS id, version_id::int AS "versionId", source_id::int AS "sourceId", row_number::int AS "rowNumber", name, uscc, enterprise_id::int AS "enterpriseId" FROM business.lead_list_row ORDER BY id ASC`,
    )
    const fileIdRows = runReadOnlyPsqlJson<{ id: number }>(
      conn,
      `SELECT id::int AS id FROM business.stored_file ORDER BY id ASC`,
    )

    const payload = {
      metadata: {
        sourceKind: 'readonly_postgres_non_production_reference',
        database: pgDatabase,
        extractedAt: new Date().toISOString(),
        readOnlyEnforced: true,
      },
      coreEnterprises,
      coreAliases,
      coreMerges,
      leadListVersions,
      leadListSources,
      leadListRows,
      leadListFileIds: fileIdRows.map(r => r.id),
    }
    writeOffGitJson(outCoreRef, payload)

    const summary = {
      metadata: payload.metadata,
      counts: {
        coreEnterprises: coreEnterprises.length,
        coreAliases: coreAliases.length,
        coreMerges: coreMerges.length,
        leadListVersions: leadListVersions.length,
        leadListSources: leadListSources.length,
        leadListRows: leadListRows.length,
        leadListFiles: fileIdRows.length,
      },
    }
    const outSummary = flags.get('out-summary')
    if (outSummary) {
      writeOffGitJson(outSummary, summary)
    }
    console.log(JSON.stringify(summary, null, 2))
    return
  }

  if (command === 'identity') {
    const snapshotFile = flags.get('snapshot')
    if (!snapshotFile) throw new Error('--snapshot is required')
    const safeSnap = requireExistingFile(snapshotFile, '--snapshot', true)
    const snapshot = JSON.parse(readFileSync(safeSnap, 'utf8')) as FrozenLegacySnapshot

    const coreFile = flags.get('core-ref')
    const coreRef = coreFile
      ? JSON.parse(readFileSync(requireExistingFile(coreFile, '--core-ref', true), 'utf8')) as {
        coreEnterprises?: CoreEnterpriseRecord[]
        coreAliases?: CoreEnterpriseAliasRecord[]
        coreMerges?: CoreEnterpriseMergeRecord[]
        leadListVersions?: LeadListVersionRef[]
        leadListSources?: LeadListSourceRef[]
        leadListRows?: LeadListRowRef[]
        leadListFileIds?: number[]
      }
      : undefined

    const sourceRows: LegacySourceIdentityRow[] = snapshot.summaryRows.map(r => ({
      sourceTable: 'enterprise_zjtx_summary',
      sourcePk: Number(r.id),
      rawCreditCode: r.credit_code == null ? null : String(r.credit_code),
      rawEnterpriseName: r.enterprise_name == null ? null : String(r.enterprise_name),
      clueSource1: r.clue_source_1 == null ? null : String(r.clue_source_1),
      clueSource2: r.clue_source_2 == null ? null : String(r.clue_source_2),
    }))

    const legacyCluePoolRows: LegacyCluePoolIdentityRow[] | undefined = snapshot.cluePoolRows?.map(r => ({
      id: Number(r.id),
      creditCode: r.credit_code == null ? null : String(r.credit_code),
      enterpriseName: r.enterprise_name == null ? null : String(r.enterprise_name),
      clueSource1: r.clue_source_1 == null ? null : String(r.clue_source_1),
      clueSource2: r.clue_source_2 == null ? null : String(r.clue_source_2),
    }))

    const result = reconcileLegacyIdentityAndLeadLists({
      sourceRows,
      coreEnterprises: coreRef?.coreEnterprises,
      coreAliases: coreRef?.coreAliases,
      coreMerges: coreRef?.coreMerges,
      leadListVersions: coreRef?.leadListVersions,
      leadListSources: coreRef?.leadListSources,
      leadListRows: coreRef?.leadListRows,
      leadListFileIds: coreRef?.leadListFileIds,
      legacyCluePoolRows,
    })

    const outDetail = flags.get('out-detail')
    if (outDetail) {
      writeOffGitJson(outDetail, result)
    }
    const outSummary = flags.get('out-summary')
    if (outSummary) {
      writeOffGitJson(outSummary, result.summary)
    }
    console.log(JSON.stringify(result.summary, null, 2))
    return
  }

  if (command === 'field-audit') {
    const snapshotFile = flags.get('snapshot')
    const sqlFile = flags.get('sql-file')
    const snapshot = snapshotFile
      ? JSON.parse(readFileSync(requireExistingFile(snapshotFile, '--snapshot', true), 'utf8')) as FrozenLegacySnapshot
      : undefined
    const sqlContract = sqlFile
      ? loadLegacyExportSqlContract(requireExistingFile(sqlFile, '--sql-file', false), statisticalYear)
      : undefined
    const report = auditFieldCatalog({
      schemaColumns: snapshot?.schemaColumns,
      sqlContract,
      statisticalYear,
    })
    const outSummary = flags.get('out-summary')
    if (outSummary) {
      writeOffGitJson(outSummary, report)
    }
    console.log(JSON.stringify(report, null, 2))
    if (!report.catalogIntegrityOk || report.schemaDrifts.length > 0 || report.exportDrifts.length > 0) {
      process.exitCode = 1
    }
    return
  }

  if (command === 'reconcile') {
    const referenceFile = flags.get('reference')
    const candidateFile = flags.get('candidate')
    if (!referenceFile || !candidateFile) {
      throw new Error('Both --reference and --candidate files are required (shared replay is not allowed)')
    }
    const baseline = readDatasetFile(referenceFile, '--reference')
    const candidate = readDatasetFile(candidateFile, '--candidate')

    let expectedKeys: string[] | undefined
    const expectedKeysFile = flags.get('expected-keys')
    const snapshotFile = flags.get('snapshot')
    if (expectedKeysFile) {
      const safeKeys = requireExistingFile(expectedKeysFile, '--expected-keys', true)
      expectedKeys = JSON.parse(readFileSync(safeKeys, 'utf8')) as string[]
    } else if (snapshotFile) {
      const safeSnap = requireExistingFile(snapshotFile, '--snapshot', true)
      const snap = JSON.parse(readFileSync(safeSnap, 'utf8')) as FrozenLegacySnapshot
      expectedKeys = snap.summaryRows.map(r =>
        r.credit_code && String(r.credit_code).trim().length > 0
          ? `USCC:${String(r.credit_code).trim().toUpperCase()}`
          : `BLANK_EZS_ID:${Number(r.id)}`,
      )
    }

    const knownLegacyRules: KnownLegacyRule[] = []
    if (flags.get('allow-eci-expansion') === 'true') {
      knownLegacyRules.push({
        id: 'legacy-eci-1-to-n-expansion',
        category: 'eci_expansion_duplicate',
        description: 'Legacy SQL LEFT JOIN enterprise_cultivation_info expands enterprises with >1 cultivation record (verified distinct ECI IDs & identical cells).',
      })
    }
    const rulesFile = flags.get('known-legacy-rules')
    if (rulesFile) {
      const resolvedRules = requireExistingFile(rulesFile, '--known-legacy-rules', false)
      const parsedRules = JSON.parse(readFileSync(resolvedRules, 'utf8')) as KnownLegacyRule[]
      knownLegacyRules.push(...parsedRules)
    }

    const result = reconcileExportDatasets(baseline, candidate, {
      expectedEnterpriseKeys: expectedKeys,
      knownLegacyRules,
      numericTolerance: flags.get('numeric-tolerance') ?? 0,
      ignoreRowOrder: flags.get('ignore-row-order') === 'true',
      strictNumericFormat: flags.get('strict-numeric-format') === 'true',
    })

    const outDetail = flags.get('out-detail')
    if (outDetail) {
      writeOffGitJson(outDetail, result.detailedDiffs)
    }
    const outSummary = flags.get('out-summary')
    if (outSummary) {
      writeOffGitJson(outSummary, result.summary)
    }
    console.log(JSON.stringify(result.summary, null, 2))
    if (!result.summary.passed) {
      process.exitCode = 1
    }
    return
  }

  console.log([
    'Usage: node tools/legacy-baseline/cli.ts <command> [options]',
    'Commands:',
    '  snapshot          --sql-file <path> [--connection local --database nb_zjtx] [--snapshot <off-git>] [--verify-against-dbx] [--out-snapshot <off-git>] [--out-summary <off-git>]',
    '  sql-reference     --sql-file <path> [--connection local --database nb_zjtx] [--page-size 750] --out-reference <off-git> [--out-summary <off-git>]',
    '  export-candidate  --snapshot <off-git> --sql-file <path> [--mode one-per-row|raw-joined] [--sort-by raw_joined|canonical_key] --out-candidate <off-git> [--out-expected-keys <off-git>]',
    '  extract-core-ref  --pg-host <host> --pg-port <port> --pg-database <db> [--pg-user <user>] --out-core-ref <off-git> [--out-summary <off-git>]',
    '  identity          --snapshot <off-git> [--core-ref <off-git>] [--out-detail <off-git>] [--out-summary <off-git>]',
    '  field-audit       [--snapshot <off-git>] [--sql-file <path>] [--stat-year 2026] [--out-summary <off-git>]',
    '  reconcile         --reference <off-git> --candidate <off-git> [--expected-keys <off-git> | --snapshot <off-git>] [--allow-eci-expansion] [--known-legacy-rules <path>] [--out-detail <off-git>] [--out-summary <off-git>]',
  ].join('\n'))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
