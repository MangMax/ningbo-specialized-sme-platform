import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type pg from 'pg'
import { expect } from 'vitest'
import { z } from 'zod'
import { nativeAppAdapter } from '../../../support/native-app'
import { postgresRuntimeFixture } from '../../../support/postgres-fixture.mjs'

type Source = {
  sourceUrl: string
  base: string
  filesDir: string
  apiToken: string
  sha256: string
  pgPool: pg.Pool
  seeded: {
    marker: string
    old: { eventId: number; evidenceId: number }
    merged: { batchId: number; receiptId: number; itemIndex: number; oldRecordId: number }
    grantBatchId: number
  }
  firstRow<T extends pg.QueryResultRow>(sql: string, ...params: unknown[]): Promise<T | undefined>
  http(path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: unknown }>
  tool(origin: string, name: string, args: Record<string, unknown>, headers?: Record<string, string>): Promise<{ body: unknown; isError: boolean }>
}

async function prepareSource({ seeded, firstRow, http }: Source) {
  const event = (await firstRow<{ id: number; uscc: string; enterpriseId: number }>(`
    SELECT ev.id::integer, e.uscc_norm AS uscc, r.enterprise_id::int AS "enterpriseId" FROM record_event ev
    JOIN record r ON r.id=ev.record_id JOIN enterprise e ON e.id=r.enterprise_id
    JOIN record_event corrected_later ON corrected_later.id=$1 AND corrected_later.record_id=ev.record_id
    WHERE r.source='jxj' AND r.title_code='specialized_sme' AND e.uscc_norm IS NOT NULL AND ev.id<>$1
    ORDER BY ev.id LIMIT 1
  `, seeded.old.eventId))!
  const snapshot = {
    idempotencyKey: 'correspondence-source', sourceKind: 'platform_export', sourceIdentity: 'history-test.xlsx',
    payload: { exportSnapshot: {
      titleCode: 'specialized_sme', year: 2026, collectedOn: '2026-11-20', originalFilename: 'history-test.xlsx', sha256: 'b'.repeat(64),
      rows: [{ sourceRowNo: 2, nameRaw: '测试来源企业', usccRaw: event.uscc, rawFields: { password: 'synthetic-private-history-value', preserved: '原始信息' } }],
    } },
  }
  const imported = await http('/api/roster/import/commit', snapshot)
  expect(imported.body).toMatchObject({ status: 'committed' })
  const scope = { enterpriseId: event.enterpriseId, titleCode: 'specialized_sme', direction: 'missing_in_miit' }
  const legacyDecision = { ...scope, action: 'replace', expectedCurrentId: null, idempotencyKey: 'native-decision-read',
    actor: { type: 'agent', id: 'decision-fixture' }, basis: 'Synthetic source decision', ruleVersion: 'fixture', effectiveAt: '2026-10-18T00:00:00Z',
    decision: { status: 'confirmed_no_diff', measureCode: 'none', verificationStatus: 'confirmed' } }
  const savedDecision = await http('/api/roster/decision-lifecycle/commands', legacyDecision)
  expect(savedDecision.status, JSON.stringify(savedDecision.body)).toBe(200)
  const decisionVersionId = z.object({ versionId: z.number() }).parse(savedDecision.body).versionId
  const withdrawal = await http('/api/roster/decision-lifecycle/commands', {
    ...scope, action: 'withdraw', expectedCurrentId: decisionVersionId, idempotencyKey: 'native-decision-withdraw',
    actor: legacyDecision.actor, basis: legacyDecision.basis, ruleVersion: legacyDecision.ruleVersion, effectiveAt: legacyDecision.effectiveAt,
  })
  expect(withdrawal.status, JSON.stringify(withdrawal.body)).toBe(200)

  const activeScope = { ...scope, direction: 'extra_in_miit' }
  const active = await http('/api/roster/decision-lifecycle/commands', { ...legacyDecision, ...activeScope, idempotencyKey: 'native-active-decision' })
  expect(active.status, JSON.stringify(active.body)).toBe(200)
  const activeDecisionId = z.object({ versionId: z.number() }).parse(active.body).versionId

  const archivedAt = '2026-10-09T01:08:28Z'
  const archived = await http('/api/roster/import/commit', {
    idempotencyKey: 'native-qualification-source', sourceKind: 'alias_evidence', sourceIdentity: '合成工信部来源',
    payload: { platformQueries: [{ interface: 'business_list', queryKey: event.uscc, titleCode: scope.titleCode, rdjb: '2',
      queriedAt: archivedAt, status: 'success', rawResponse: '{}', relations: [{ sequenceNo: 1, enterpriseId: event.enterpriseId, usccRaw: event.uscc,
        nameRaw: '合成迁入核验', matchBasis: 'uscc', verificationStatus: 'confirmed' }] }] },
  })
  expect(archived.status, JSON.stringify(archived.body)).toBe(200)
  expect(archived.body).toMatchObject({ status: 'committed' })
  const archiveCoordinates = z.object({ queryId: z.number().int().positive(), relationId: z.number().int().positive() })
    .parse(await firstRow(`SELECT c.public_id::int AS "queryId",o.public_id::int AS "relationId" FROM platform_collection c
      JOIN platform_business_observation o ON o.collection_id=c.id WHERE c.query_key=$1 AND c.queried_at=$2`, event.uscc, archivedAt))
  return { event, snapshot, scope, legacyDecision, decisionVersionId, activeScope, activeDecisionId, archiveCoordinates }
}

export type ReceiptRestore = Awaited<ReturnType<typeof restoreReceipts>>

export async function restoreReceipts(source: Source) {
  const facts = await prepareSource(source)
  const dir = mkdtempSync(join(tmpdir(), 'receipt-restore-'))
  let db: Awaited<ReturnType<typeof postgresRuntimeFixture>> | undefined
  let app: ReturnType<typeof nativeAppAdapter> | undefined
  async function close() {
    try { await app?.close() }
    finally {
      try { db?.close() }
      finally { rmSync(dir, { recursive: true, force: true }) }
    }
  }
  try {
    db = await postgresRuntimeFixture({
      dir, restoreFrom: source.sourceUrl,
      bin: process.env.TEST_IMPORT_RECEIPTS_PG_BIN || process.env.ROSTER_TEST_POSTGRES_BIN,
    })
    const { env, log, psql } = db
    const provider = join(dir, 'snapshot-provider.mjs')
    writeFileSync(provider, `
      const native = globalThis.fetch
      globalThis.fetch = (input, init) => {
        const url = new URL(String(input))
        if (url.hostname !== 'zjtx.miit.gov.cn') return native(input,init)
        const grid = url.pathname.endsWith('/queryList') ? 'applyGrid'
          : url.pathname.endsWith('/queryBusList') ? 'businessGrid' : 'businessListGrid'
        return Promise.resolve(Response.json({zrarData:{grid:{[grid]:{pageSet:[],page:1,pageSize:50,maxCount:0,maxPage:1}}}}))
      }
    `)
    const createApp = (filesDir: string) => nativeAppAdapter({ dir, token: source.apiToken, launch: ({ cwd, port }) => ({
      args: ['--import', provider, join(cwd, '.output/server/index.mjs')],
      env: { ...env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port),
        MIIT_COOKIE: 'sid=synthetic-snapshot-cookie', NUXT_FILES_DIR: filesDir, NUXT_RECONCILE_PATH: join(dir, 'reconcile.json') },
    }) })
    app = createApp(source.filesDir)
    await app.start()
    const { url, request } = app
    const nativeTool = (name: string, args: Record<string, unknown>, headers?: Record<string, string>) =>
      source.tool(url(''), name, args, headers)
    const post = (path: string, body: unknown) => request(path, { method: 'POST', body: JSON.stringify(body) })
    const createSnapshotApp = () => {
      const files = join(dir, 'snapshot-files')
      mkdirSync(files)
      return createApp(files)
    }
    return {
      ...facts, source, app, createSnapshotApp, nativeTool, post, close,
      preflight: (body: unknown) => post('/api/roster/import/preflight', body),
      stage: (body: unknown) => post('/api/roster/import/commit', body),
      sql: (query: string) => psql(['-Atc', query]).trim(),
      pgBin: env.NUXT_POSTGRES_BIN,
      logTail: () => readFileSync(log, 'utf8').slice(-4000),
    }
  } catch (error) {
    await close()
    throw error
  }
}
