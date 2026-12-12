import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { expect, it, vi } from 'vitest'
import { useIsolatedPostgresCases } from '../../support/isolated-postgres-cases'
import { postgresFixturePool, postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import type { PostgresJobContext } from '../../../layers/core/server/public'
import { legacyIndicatorPullSpec } from '../../../layers/economic-indicators/server/utils/indicator-pull'
import { annualObservations, indicatorSourceColumns } from '../../../layers/economic-indicators/server/utils/source-observations'

const openDatabase = useIsolatedPostgresCases()

const read = vi.hoisted(() => vi.fn())
vi.mock('../../../layers/economic-indicators/server/utils/indicator-source', () => ({ readIndicatorSource: read }))

it('keeps committed observation counts on retry through source outage, cancellation and a new scan', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'annual-retry-'))
  const fixture = await postgresRuntimeFixture({ dir })
  const connection = postgresFixturePool({ connectionString: fixture.url, options: '-c search_path=business,public' })
  try {
    const { pool } = connection
    await pool.query("INSERT INTO enterprise(name, name_norm, uscc_norm) VALUES ('指标甲','指标甲','91330200000000000E')")
    const previous = { observations: 7, pending: 2, removed: 1 }
    const ctx: PostgresJobContext = {
      db: drizzle(pool), jobId: 'annual', filesDir: dir, signal: new AbortController().signal, logContext: {},
      executionPrincipal: { type: 'job_worker', id: 'annual', via: 'job_runner',
        initiatedBy: { type: 'admin', via: 'session', id: 'alice' } },
      previousCheckpoint: { result: previous, progress: { done: 250, total: 251 } },
      progress: vi.fn(), checkpoint: vi.fn(), cancelled: async () => false, trackSubmissions: run => run(() => {}),
    }
    const run = (context = ctx) => legacyIndicatorPullSpec.postgres!.run(context, {}, undefined)
    read.mockRejectedValueOnce(new Error('offline'))
    expect(await run()).toMatchObject({ result: previous, error: expect.stringContaining('无法读取') })
    expect(await legacyIndicatorPullSpec.postgres!.run({ ...ctx, cancelled: async () => true }, {}, undefined))
      .toEqual({ result: previous, cancelled: true })
    const source = (id: number, credit_code: string, revenue_scale_thisyear: string | null) => ({
      ...Object.fromEntries(indicatorSourceColumns.map(column => [column, null])), id, credit_code, revenue_scale_thisyear,
    })
    const a = '91330200000000000E', b = '91330200000000003P'
    read.mockResolvedValue([source(1, a, '172.33')])
    const result = { observations: 8, pending: 0, removed: 0 }
    expect(await run()).toEqual({ result, progress: { done: 1, total: 1 } })
    expect(ctx.progress).not.toHaveBeenCalled()
    expect(ctx.checkpoint).toHaveBeenCalledWith(result, expect.anything(), { done: 1, total: 1 })
    expect((await pool.query('SELECT amount FROM enterprise_indicator_value')).rows).toEqual([{ amount: '172.33' }])
    const fresh = { ...ctx, previousCheckpoint: undefined }
    await pool.query("INSERT INTO enterprise(name, name_norm, uscc_norm) VALUES ('指标乙','指标乙','91330200000000003P')")
    read.mockResolvedValue([source(303, a, '44.00'), source(2, b, '4.00')])
    expect(await run(fresh)).toMatchObject({ result: { observations: 2, pending: 0 } })
    const current = (id: number) => annualObservations(ctx.db, id, 2025)
    expect(await current(1)).toMatchObject([{ sourceRowId: 303, amount: '44.00' }])
    expect(await run(fresh)).toMatchObject({ result: { observations: 0, pending: 0 } })
    read.mockResolvedValue([source(303, b, '45.00'), source(2, a, '5.00')])
    expect(await run(fresh)).toMatchObject({ result: { observations: 0, pending: 2 } })
    expect(await current(1)).toMatchObject([{ sourceRowId: 303, amount: '44.00' }])
    expect(await current(2)).toMatchObject([{ sourceRowId: 2, amount: '4.00' }])
    read.mockResolvedValue([source(1, a, null)])
    expect(await run(fresh)).toMatchObject({ result: { observations: 1, pending: 0 } })
    expect(await current(1)).toMatchObject([{ sourceRowId: 1, amount: null }])
    expect(await current(2)).toMatchObject([{ sourceRowId: 2, amount: '4.00' }])
  } finally {
    await connection.close()
    fixture.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 30_000)

it('rechecks annual ownership after planning and skips an owner removed before the write', async () => {
  const db = openDatabase()
  const pool = db.$client
  await pool.query(`INSERT INTO enterprise(name, name_norm, uscc_norm) VALUES
    ('原企业','原企业','９１３３０２０００００００００００ｅ'), ('保留企业','保留企业',NULL)`)
  const row = { ...Object.fromEntries(indicatorSourceColumns.map(column => [column, null])),
    id: 17, credit_code: '91330200000000000E', revenue_scale_thisyear: '8.75' }
  read.mockResolvedValue([row])
  const checkpoint = vi.fn()
  const run = (change: string) => {
    let checks = 0
    const ctx: PostgresJobContext = {
      db, jobId: 'annual', filesDir: '', signal: new AbortController().signal, logContext: {},
      executionPrincipal: { type: 'job_worker', id: 'annual', via: 'job_runner',
        initiatedBy: { type: 'admin', via: 'session', id: 'alice' } },
      progress: vi.fn(), checkpoint, trackSubmissions: run => run(() => {}),
      cancelled: async () => {
        if (++checks === 2) await pool.query(change)
        return false
      },
    }
    return legacyIndicatorPullSpec.postgres!.run(ctx, {}, undefined)
  }
  await expect(run("UPDATE enterprise SET uscc_norm = '91330200000000003P' WHERE id = 1"))
    .rejects.toThrow('同步期间企业身份已变更')
  await pool.query("UPDATE enterprise SET uscc_norm = '９１３３０２０００００００００００ｅ' WHERE id = 1")
  await expect(run("INSERT INTO enterprise_merge VALUES (1, 2, '归并', '2026-01-01')"))
    .rejects.toThrow('同步期间企业身份已变更')
  expect(checkpoint).not.toHaveBeenCalled()
  expect(await run("INSERT INTO enterprise_directory(enterprise_id,removed_reason) VALUES (2,'已移出')"))
    .toMatchObject({ result: { observations: 0, pending: 0, removed: 1 } })
  expect((await pool.query('SELECT enterprise_id FROM enterprise_indicator_value')).rows).toEqual([])
  expect(await run("UPDATE enterprise_directory SET removed_reason = NULL WHERE enterprise_id = 2"))
    .toMatchObject({ result: { observations: 1, pending: 0, removed: 0 } })
  expect(await annualObservations(db, 2, 2025)).toMatchObject([{ sourceRowId: 17, amount: '8.75' }])
})
