import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { expect, it } from 'vitest'
import { postgresFixturePool, postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { syncServices, readServices, type ServiceSource } from '../../../layers/enterprise-history/server/utils/service-history'

it('服务历史新装与升级等价，按原单重拉并隔离跨企业反馈', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'service-history-'))
  const pg = await postgresRuntimeFixture({ dir })
  const { pool, close } = postgresFixturePool({ connectionString: pg.url })
  try {
    const db = drizzle(pool)
    const apply = (source: ServiceSource) => db.transaction(tx => syncServices(tx, source, async () => false))
    const columns = () => pg.psql(['-Atc', "SELECT table_name,column_name,data_type,is_nullable FROM information_schema.columns WHERE table_schema='business' ORDER BY 1,2"])
    const fresh = columns()
    await pool.query(`DROP TABLE business.visit_transfer_event,business.visit_transfer_order,business.enterprise_demand,
      business.training_task,business.training_assignment,business.service_team_task,business.service_team_round`)
    pg.psql(['-f', 'upgrade/pg/2026-11-catalog-comments/apply.sql'])
    for (let i = 0; i < 2; i++) pg.psql(['-f', 'upgrade/pg/2026-12-enterprise-service/apply.sql'])
    expect(columns()).toBe(fresh)
    const creditCode = '91330200000000000E', other = '91330200000000003P'
    await pool.query("INSERT INTO business.enterprise(name,name_norm,uscc_norm) VALUES ('甲','甲',$1),('乙','乙',$2)", [creditCode, other])
    const requests = ['9','10'].map(sourceId => ({ sourceId, creditCode, typeIds: ['1'], typeNames: ['融资'],
      remark: '内容' + sourceId, handlingStatus: '未办结', createdAt: '2026-09-21 00:00:00', updatedAt: null }))
    const training: ServiceSource = { kind: 'training', tasks: [{ sourceId: '58', name: '专题', scheduledAt: '2026-09-25', place: null }],
      assignments: [{ sourceId: '264', taskId: '58', creditCode, completionState: 0, trainingTime: null }] }
    const source: ServiceSource = { kind: 'service',
      tasks: [{ sourceId: '2', creditCode, organization: '服务团', content: '协助', submittedAt: null, status: 2 }],
      rounds: ['9223372036854775810', '9223372036854775811'].map(sourceId => ({
        sourceId, taskId: '2', creditCode, contactedAt: null, feedback: '甲的反馈', opinion: null, status: 2,
      })) }
    for (let i = 0; i < 2; i++) {
      await apply({ kind: 'demand', requests })
      await apply(training)
      expect(await apply(source)).toEqual({ count: 3, pending: 0 })
    }
    const first = await readServices(db, 1)
    expect(first.training).toMatchObject([{ assignment: { completionState: 0, trainingTime: null } }])
    expect(first.services[0]?.rounds).toHaveLength(2)
    requests[1]!.handlingStatus = '已办结'
    training.tasks[0]!.scheduledAt = '2026-10-01'
    training.assignments[0]!.completionState = 1
    await apply({ kind: 'demand', requests: [requests[1]!] })
    await apply(training)
    const second = await readServices(db, 1)
    expect(second.demands.map(r => [r.sourceId, r.handlingStatus]).sort()).toEqual([['10', '已办结'], ['9', '未办结']])
    expect(second.training).toMatchObject([{ task: { scheduledAt: '2026-10-01 00:00:00' }, assignment: { completionState: 1, trainingTime: null } }])
    source.tasks[0]!.creditCode = other
    expect(await apply({ ...source, rounds: source.rounds.slice(0, 1) })).toEqual({ count: 2, pending: 1 })
    expect((await readServices(db, 1)).services).toEqual([])
    expect((await readServices(db, 2)).services).toMatchObject([{ rounds: [] }])
    source.tasks[0]!.creditCode = creditCode
    await apply(source)
    expect((await readServices(db, 1)).services).toEqual(first.services)
  } finally {
    await close()
    pg.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 30000)
