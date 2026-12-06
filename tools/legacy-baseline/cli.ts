import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  buildBaselineSummary,
  collectFrozenSnapshotFromDbx,
  evaluateLegacyExportRows,
  type FrozenLegacySnapshot,
} from './baseline.ts'
import { DbxReadOnlyClient } from './dbx-client.ts'
import { auditFieldCatalog } from './field-audit.ts'
import {
  reconcileLegacyIdentityAndLeadLists,
  type CoreEnterpriseRecord,
  type LeadListRowRef,
  type LeadListSourceRef,
  type LeadListVersionRef,
  type LegacySourceIdentityRow,
} from './identity-reconcile.ts'
import { assertOffGitOutputPath } from './privacy-guard.ts'
import { reconcileExportDatasets, type ExportTableDataset } from './reconcile.ts'
import { loadLegacyExportSqlContract } from './sql-contract.ts'

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))

function parseArgs(argv: string[]): { command: string, flags: Map<string, string> } {
  const [command = 'help', ...rest] = argv
  const flags = new Map<string, string>()
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i]!
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = rest[i + 1]
      if (next && !next.startsWith('--')) {
        flags.set(key, next)
        i += 1
      } else {
        flags.set(key, 'true')
      }
    }
  }
  return { command, flags }
}

function writeOffGitJson(path: string, data: unknown): string {
  const safePath = assertOffGitOutputPath(path, REPO_ROOT)
  mkdirSync(dirname(safePath), { recursive: true })
  writeFileSync(safePath, JSON.stringify(data, null, 2), 'utf8')
  return safePath
}

function snapshotToDataset(
  snapshot: FrozenLegacySnapshot,
  sqlFile: string,
  statisticalYear: number,
  includeEciExpansion: boolean,
): ExportTableDataset {
  const contract = loadLegacyExportSqlContract(sqlFile, statisticalYear)
  const rows = evaluateLegacyExportRows(snapshot, contract, { includeEciExpansion })
  return {
    headers: contract.activeHeaders,
    rows: rows.map(r => ({
      enterpriseKey: r.normalizedCreditCode ? `USCC:${r.normalizedCreditCode}` : `BLANK_EZS_ID:${r.ezsId}`,
      rowId: `${r.ezsId}:${r.eciId ?? 0}`,
      cells: r.cells,
    })),
  }
}

async function main(): Promise<void> {
  const { command, flags } = parseArgs(process.argv.slice(2))
  const statisticalYear = Number(flags.get('stat-year') ?? '2026')
  const sqlFile = flags.get('sql-file')
  const snapshotFile = flags.get('snapshot')

  if (command === 'snapshot') {
    if (!sqlFile) throw new Error('--sql-file is required')
    const connectionName = flags.get('connection') ?? 'local'
    const database = flags.get('database') ?? 'nb_zjtx'
    const contract = loadLegacyExportSqlContract(sqlFile, statisticalYear)

    let snapshot: FrozenLegacySnapshot
    if (snapshotFile) {
      snapshot = JSON.parse(readFileSync(snapshotFile, 'utf8')) as FrozenLegacySnapshot
    } else {
      const client = new DbxReadOnlyClient({ connectionName, database })
      try {
        snapshot = await collectFrozenSnapshotFromDbx(client, { connectionName, database, statisticalYear })
      } finally {
        await client.close()
      }
    }

    const summary = buildBaselineSummary(snapshot, contract)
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

  if (command === 'identity') {
    if (!snapshotFile) throw new Error('--snapshot is required')
    const snapshot = JSON.parse(readFileSync(snapshotFile, 'utf8')) as FrozenLegacySnapshot
    const coreFile = flags.get('core-ref')
    const coreRef = coreFile
      ? JSON.parse(readFileSync(coreFile, 'utf8')) as {
        coreEnterprises?: CoreEnterpriseRecord[]
        leadListVersions?: LeadListVersionRef[]
        leadListSources?: LeadListSourceRef[]
        leadListRows?: LeadListRowRef[]
      }
      : {}

    const sourceRows: LegacySourceIdentityRow[] = snapshot.summaryRows.map(r => ({
      sourceTable: 'enterprise_zjtx_summary',
      sourcePk: Number(r.id),
      rawCreditCode: r.credit_code == null ? null : String(r.credit_code),
      rawEnterpriseName: r.enterprise_name == null ? null : String(r.enterprise_name),
      clueSource1: r.clue_source_1 == null ? null : String(r.clue_source_1),
      clueSource2: r.clue_source_2 == null ? null : String(r.clue_source_2),
    }))

    const result = reconcileLegacyIdentityAndLeadLists({
      sourceRows,
      coreEnterprises: coreRef.coreEnterprises ?? [],
      leadListVersions: coreRef.leadListVersions ?? [],
      leadListSources: coreRef.leadListSources ?? [],
      leadListRows: coreRef.leadListRows ?? [],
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
    const snapshot = snapshotFile
      ? JSON.parse(readFileSync(snapshotFile, 'utf8')) as FrozenLegacySnapshot
      : undefined
    const sqlContract = sqlFile ? loadLegacyExportSqlContract(sqlFile, statisticalYear) : undefined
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
    return
  }

  if (command === 'reconcile') {
    if (!snapshotFile || !sqlFile) throw new Error('--snapshot and --sql-file are required')
    const mode = flags.get('mode') ?? 'raw-vs-one-per-row'
    const snapshot = JSON.parse(readFileSync(snapshotFile, 'utf8')) as FrozenLegacySnapshot
    const expectedKeys = snapshot.summaryRows.map(r =>
      r.credit_code && String(r.credit_code).trim().length > 0
        ? `USCC:${String(r.credit_code).trim().toUpperCase()}`
        : `BLANK_EZS_ID:${Number(r.id)}`,
    )

    let baseline: ExportTableDataset
    let candidate: ExportTableDataset
    let knownLegacyRules: { id: string, category: 'eci_expansion_duplicate', description: string }[] = []

    if (mode === 'self-check') {
      baseline = snapshotToDataset(snapshot, sqlFile, statisticalYear, false)
      candidate = snapshotToDataset(snapshot, sqlFile, statisticalYear, false)
    } else if (mode === 'raw-vs-one-per-row') {
      baseline = snapshotToDataset(snapshot, sqlFile, statisticalYear, true)
      candidate = snapshotToDataset(snapshot, sqlFile, statisticalYear, false)
      knownLegacyRules = [{
        id: 'legacy-eci-1-to-n-expansion',
        category: 'eci_expansion_duplicate',
        description: 'Legacy SQL LEFT JOIN enterprise_cultivation_info expands enterprises with >1 cultivation record.',
      }]
    } else {
      throw new Error(`Unsupported --mode: ${mode}`)
    }

    const result = reconcileExportDatasets(baseline, candidate, {
      expectedEnterpriseKeys: expectedKeys,
      knownLegacyRules,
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
    return
  }

  console.log([
    'Usage: node tools/legacy-baseline/cli.ts <command> [options]',
    'Commands:',
    '  snapshot    --sql-file <path> [--connection local --database nb_zjtx] [--snapshot <path>] [--out-snapshot <off-git>] [--out-summary <off-git>]',
    '  identity    --snapshot <path> [--core-ref <path>] [--out-detail <off-git>] [--out-summary <off-git>]',
    '  field-audit [--snapshot <path>] [--sql-file <path>] [--stat-year 2026] [--out-summary <off-git>]',
    '  reconcile   --snapshot <path> --sql-file <path> [--mode self-check|raw-vs-one-per-row] [--out-detail <off-git>] [--out-summary <off-git>]',
  ].join('\n'))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}
