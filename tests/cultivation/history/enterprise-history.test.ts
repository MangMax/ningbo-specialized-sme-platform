import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { expect, it } from 'vitest'
import { readLatestCultivation } from '../../../layers/cultivation/server/public'
import { readCultivationHistory } from '../../../layers/cultivation/server/history'
import { syncCultivation } from '../../../layers/cultivation/server/sync'
import { postgresFixturePool, postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

it.skipIf(!process.env.ROSTER_TEST_POSTGRES_BIN)('PostgreSQL keeps membership, application and round identities separate across pulls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cultivation-'))
  try {
    const pg = await postgresRuntimeFixture({ dir })
    const connection = postgresFixturePool({ connectionString: pg.url, options: '-c search_path=business,public' })
    try {
      await connection.pool.query(`INSERT INTO business.enterprise(name, name_norm, uscc_norm) VALUES
        ('甲','甲','91330200000000000E'), ('乙','乙','91330200000000003P'),
        ('重名','重名','91330200000000002L'), ('重名','重名','９１３３０２００００００００００２Ｌ')`)
      const db = drizzle(connection.pool)
      const creditCode = ' ９１３３０２00000000000Ｅ '
      const member = { creditCode, libraryCode: '1' as string | null, batch: '第八批', remark: null }
      const session = {
        creditCode: creditCode as string | null, applicationId: 1, roundNumber: 1, conductedAt: '2024-05-01 13:00:00',
        issueDescription: '首次', nextStepSuggestion: '建议', organizerOpinion: null, departmentOpinion: null,
      }
      const source = {
        memberships: [
          { ...member, sourceId: '18446744073709551614' },
          { ...member, sourceId: '18446744073709551615', libraryCode: '5' },
          { ...member, sourceId: '3', creditCode: '91330200000000003P' },
          { ...member, sourceId: '4', creditCode: '91330200000000002L' },
        ],
        applications: [
          { sourceId: 1, creditCode, declareYear: 2024 },
          { sourceId: 2, creditCode, declareYear: 2025 },
          { sourceId: 3, creditCode, declareYear: 2025 },
          { sourceId: 4, creditCode, declareYear: null },
          { sourceId: 5, creditCode: null, declareYear: 2027 },
        ],
        sessions: [
          { ...session, sourceId: 1 }, { ...session, sourceId: 2 },
          { ...session, sourceId: 3, conductedAt: null },
          { ...session, sourceId: 4, roundNumber: 2 },
          { ...session, sourceId: 5, applicationId: 2 },
          { ...session, sourceId: 6, applicationId: 5 },
          { ...session, sourceId: 7, applicationId: 99 },
        ],
      }
      const pull = () => db.transaction(tx => syncCultivation(tx, source, async () => {}))
      const counts = { memberships: 3, applications: 4, sessions: 5, pending: 4 }
      expect(await pull()).toEqual(counts)
      const versions = async () => (await connection.pool.query(`
        SELECT 'M' AS kind, source_id, xmin::text FROM business.cultivation_membership
        UNION ALL SELECT 'A', source_id, xmin::text FROM business.cultivation_application
        UNION ALL SELECT 'S', source_id, xmin::text FROM business.mentoring_session ORDER BY kind,source_id`)).rows
      const original = await versions()
      expect(await pull()).toEqual(counts)
      expect(await versions()).toEqual(original)
      const history = await readCultivationHistory(db, 1)
      expect(history?.memberships.map(m => m.sourceId)).toEqual(['18446744073709551614', '18446744073709551615'])
      expect(history?.latestYear).toBe(2025)
      expect(history?.applications.map(a => [a.sourceId, a.sessions.map(s => [s.sourceId, s.latestInRound])])).toEqual([
        [3, []], [2, [[5, true]]], [1, [[2, true], [1, false], [3, false], [4, true]]], [4, []],
      ])
      expect(await readCultivationHistory(db, 2)).toMatchObject({ applications: [], latestYear: null, memberships: [{ sourceId: '3' }] })
      expect(await readCultivationHistory(db, 3)).toMatchObject({ memberships: [], applications: [] })
      expect(await readCultivationHistory(db, 99)).toBeNull()
      source.sessions[0]!.issueDescription = '已更新'
      source.applications[2]!.declareYear = 2026
      source.memberships[0]!.batch = '新批次'
      source.memberships[0]!.libraryCode = null
      await pull()
      const changed = await readCultivationHistory(db, 1)
      expect(changed?.latestYear).toBe(2026)
      expect(changed?.memberships[0]).toMatchObject({ sourceId: '18446744073709551614', batch: '新批次', libraryCode: null })
      expect(changed?.applications[2]?.sessions[1]?.issueDescription).toBe('已更新')

      // Previously linked rows must not follow an application to a new owner without fresh evidence.
      source.sessions.push({ ...session, sourceId: 9, creditCode: null, issueDescription: '甲企未附码辅导' })
      expect(await pull()).toMatchObject({ sessions: 6 })
      source.applications[0]!.creditCode = '91330200000000003P'
      source.applications[0]!.declareYear = 2028
      source.applications[2]!.creditCode = null
      source.memberships[0]!.creditCode = ''
      source.sessions[0]!.issueDescription = '乙的新辅导'
      source.sessions[0]!.creditCode = '91330200000000003P'
      source.sessions.push({ ...session, sourceId: 8, issueDescription: '甲企的记录仍引用旧申报' })
      source.sessions[1]!.applicationId = 5
      source.sessions[2]!.applicationId = 99
      source.sessions.splice(3, 1)
      for (let attempt = 0; attempt < 2; attempt++) {
        await pull()
        const a = await readCultivationHistory(db, 1)
        expect(a?.memberships.map(row => row.sourceId)).toEqual(['18446744073709551615'])
        expect(a?.applications.map(row => row.sourceId)).toEqual([2, 4])
        const b = await readCultivationHistory(db, 2)
        expect(b?.applications).toMatchObject([{ sourceId: 1, sessions: [{ sourceId: 1, issueDescription: '乙的新辅导' }] }])
        expect((await readLatestCultivation(db, [2])).get(2)).toMatchObject({
          declareYear: 2028, rounds: [{ roundNumber: 1, issueDescription: '乙的新辅导' }],
        })
      }
      source.sessions.find(row => row.sourceId === 9)!.creditCode = '91330200000000003P'
      await pull()
      const restored = await readCultivationHistory(db, 2)
      expect(restored?.applications[0]?.sessions.map(row => row.sourceId)).toEqual([9, 1])
    } finally {
      await connection.close()
      pg.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
