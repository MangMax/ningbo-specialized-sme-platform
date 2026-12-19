import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { expect, it } from 'vitest'
import { postgresFixturePool, postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { registerHistory } from '../../../layers/enterprise-history/server/utils/register-history'

it('新装和存量升级均保留独立转办，重拉更新原单且不生成办理任务', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enterprise-history-'))
  const fixture = await postgresRuntimeFixture({ dir })
  const { pool, close } = postgresFixturePool({ connectionString: fixture.url })
  const db = drizzle(pool)
  try {
    const columns = () => fixture.psql(['-At', '-c', `
      SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
      WHERE table_schema='business' AND table_name IN ('enterprise_visit','enterprise_transfer')
      ORDER BY table_name, ordinal_position`]).trim().split('\n')
    const fresh = columns()
    expect(fresh).toHaveLength(18)
    const creditCode = '91330200000000000E'
    await pool.query("INSERT INTO business.enterprise(name,name_norm,uscc_norm) VALUES ('甲','甲',$1)", [creditCode])
    await pool.query('DROP TABLE business.visit_transfer_event, business.visit_transfer_order, business.enterprise_visit, business.enterprise_transfer')
    const upgrade = () => fixture.psql(['-f', 'upgrade/pg/2026-12-enterprise-history/apply.sql'])
    upgrade()
    expect(columns()).toEqual(fresh)
    const ticket = {
      sourceId: '18446744073709551615', creditCode, sourceVisitId: '42', transferNo: 'T1',
      reviewStatus: '待审核', transferNote: null, reviewComment: null, submittedAt: null, reviewedAt: null,
    }
    const visit = {
      sourceId: '42', creditCode, declareYear: 2026, visitDate: null, visitType: null,
      saveStatus: 0, enterpriseAppealRecord: null, appealResolutionSuggestion: null,
    }
    const pull = (visits: typeof visit[]) => db.transaction(tx =>
      registerHistory(tx, { visits, transfers: [ticket] }, async () => false))
    expect(await pull([])).toMatchObject({ transfers: 1, missing: 1 })
    upgrade()
    expect((await pool.query('SELECT source_id, review_status, visit_link_status FROM business.enterprise_transfer')).rows)
      .toEqual([{ source_id: ticket.sourceId, review_status: '待审核', visit_link_status: 'missing' }])
    ticket.reviewStatus = '退回'
    await pull([visit])
    await pull([visit])
    expect((await pool.query('SELECT source_id, review_status, visit_link_status FROM business.enterprise_transfer')).rows)
      .toEqual([{ source_id: ticket.sourceId, review_status: '退回', visit_link_status: 'linked' }])
    expect((await pool.query('SELECT source_id FROM business.enterprise_visit')).rows).toEqual([{ source_id: 42 }])
    const other = '91330200000000003P'
    await pool.query("INSERT INTO business.enterprise(name,name_norm,uscc_norm) VALUES ('乙','乙',$1)", [other])
    ticket.creditCode = '91330200000000005X'
    ticket.reviewStatus = '待审核'
    visit.creditCode = other
    for (let i = 0; i < 2; i++) {
      expect(await pull([visit])).toMatchObject({ visits: 1, transfers: 0, pending: 1 })
      expect((await pool.query('SELECT enterprise_id FROM business.enterprise_transfer')).rows).toEqual([{ enterprise_id: null }])
    }
    ticket.creditCode = creditCode
    expect(await pull([visit])).toMatchObject({ transfers: 1, conflicts: 1 })
    visit.creditCode = ''
    expect(await pull([visit])).toMatchObject({ visits: 0, pending: 1 })
    expect((await pool.query('SELECT enterprise_id FROM business.enterprise_visit')).rows).toEqual([{ enterprise_id: null }])
    visit.creditCode = creditCode
    expect(await pull([visit])).toMatchObject({ visits: 1, transfers: 1, conflicts: 0 })
    expect((await pool.query('SELECT source_id, review_status, visit_link_status FROM business.enterprise_transfer')).rows)
      .toEqual([{ source_id: ticket.sourceId, review_status: '待审核', visit_link_status: 'linked' }])
    // Detaching large sets of unverified originals must not block valid updates.
    const invalid = Array.from({ length: 65_535 }, (_, i) => ({ sourceId: String(i + 100), creditCode: null }))
    const counts = await db.transaction(tx => registerHistory(tx, {
      visits: [{ ...visit, enterpriseAppealRecord: '有效更新' }, ...invalid.map(row => ({ ...visit, ...row }))],
      transfers: [{ ...ticket, reviewStatus: '已退回' }, ...invalid.map(row => ({ ...ticket, ...row }))],
    }, async () => false))
    expect(counts).toMatchObject({ visits: 1, transfers: 1, pending: 131_070 })
    expect((await pool.query('SELECT enterprise_appeal_record FROM business.enterprise_visit')).rows)
      .toEqual([{ enterprise_appeal_record: '有效更新' }])
    expect((await pool.query('SELECT review_status FROM business.enterprise_transfer')).rows).toEqual([{ review_status: '已退回' }])
    const batch = {
      visits: Array.from({ length: 1001 }, (_, i) => ({ ...visit, sourceId: String(i + 100) })),
      transfers: Array.from({ length: 1001 }, (_, i) => ({ ...ticket, sourceId: String(i + 100), sourceVisitId: String(i + 100) })),
    }
    const sync = (cancelled = async () => false) => db.transaction(tx => registerHistory(tx, batch, cancelled))
    const versions = async () => (await pool.query(`
      SELECT 'V' AS kind, source_id::text AS id, xmin::text FROM business.enterprise_visit
      UNION ALL SELECT 'T', source_id, xmin::text FROM business.enterprise_transfer ORDER BY kind,id`)).rows
    expect(await sync()).toEqual({ visits: 1001, transfers: 1001, pending: 0, missing: 0, conflicts: 0 })
    const original = await versions()
    await sync()
    expect(await versions()).toEqual(original)

    batch.visits[0]!.saveStatus = 1
    batch.transfers[1000]!.reviewStatus = '已退回'
    let checks = 0
    await expect(sync(async () => ++checks === 2)).rejects.toThrow('已取消')
    expect(await versions()).toEqual(original)
    await sync()
    const changed = (await versions()).filter((row, i) => row.xmin !== original[i].xmin)
    expect(changed).toMatchObject([{ kind: 'T', id: '1100' }, { kind: 'V', id: '100' }])
    expect((await pool.query('SELECT count(*) FROM business.job')).rows[0].count).toBe('0')
  } finally {
    await close()
    fixture.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 30_000)
