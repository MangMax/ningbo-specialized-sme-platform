import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { expect, it } from 'vitest'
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
      const member = { creditCode, libraryCode: '1', batch: '第八批', remark: null }
      const session = {
        applicationId: 1, roundNumber: 1, conductedAt: '2024-05-01 13:00:00',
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
      expect(await pull()).toEqual(counts)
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
      await pull()
      const changed = await readCultivationHistory(db, 1)
      expect(changed?.latestYear).toBe(2026)
      expect(changed?.memberships[0]?.batch).toBe('新批次')
      expect(changed?.applications[2]?.sessions[1]?.issueDescription).toBe('已更新')
    } finally {
      await connection.close()
      pg.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
