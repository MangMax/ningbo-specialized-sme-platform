import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { expect, it } from 'vitest'
import { readLatestCultivation } from '../../../layers/cultivation/server/public'
import { postgresFixturePool, postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

it.skipIf(!process.env.ROSTER_TEST_POSTGRES_BIN)('PostgreSQL reads only the latest application and the newest detail per round in the caller snapshot', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'latest-cultivation-'))
  try {
    const pg = await postgresRuntimeFixture({ dir })
    const connection = postgresFixturePool({ connectionString: pg.url, options: '-c search_path=business,public' })
    try {
      await connection.pool.query(`
          INSERT INTO enterprise(id, name, name_norm) VALUES (1,'甲','甲'), (2,'乙','乙'), (3,'丙','丙'), (4,'丁','丁');
          INSERT INTO cultivation_application(enterprise_id, source_id, declare_year) VALUES
            (1::bigint, 1, 2023), (1, 2, 2025), (1, 3, 2025), (1, 4, NULL),
            (2, 5, 2024), (3, 6, NULL), (4, 7, 2026);
          INSERT INTO mentoring_session(source_id, application_id, round_number, conducted_at, issue_description,
            next_step_suggestion, organizer_opinion, department_opinion) VALUES
            (1, 1, 1, timestamp '2023-01-01', '往年', NULL, NULL, NULL),
            (2, 2, 1, NULL, '同年较早申报', NULL, NULL, NULL),
            (3, 5, 2, NULL, '第二轮', NULL, NULL, NULL),
            (4, 5, 1, timestamp '2024-03-02 12:30:00', '同轮更早', NULL, NULL, NULL),
            (5, 5, 1, timestamp '2024-03-02 12:30:00', '存在问题', '建议', '承办', '处室'),
            (6, 5, 1, NULL, '时间未填', NULL, NULL, NULL),
            (7, 5, 1, timestamp '2024-01-01', '更早时间', NULL, NULL, NULL),
            (8, 5, 4, NULL, '范围外', NULL, NULL, NULL)`)
      await drizzle(connection.pool).transaction(async tx => {
        expect(await readLatestCultivation(tx, [])).toEqual(new Map())
        const latest = await readLatestCultivation(tx, [1, 2, 3, 2, 99])
        expect([...latest.keys()]).toEqual([1, 2])
        expect(latest.get(1)).toEqual({ declareYear: 2025, rounds: [] })
        expect(latest.get(2)).toEqual({ declareYear: 2024, rounds: [
          { roundNumber: 1, conductedAt: '2024-03-02 12:30:00', issueDescription: '存在问题',
            nextStepSuggestion: '建议', organizerOpinion: '承办', departmentOpinion: '处室' },
          { roundNumber: 2, conductedAt: null, issueDescription: '第二轮',
            nextStepSuggestion: null, organizerOpinion: null, departmentOpinion: null },
        ] })
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
    } finally {
      await connection.close()
      pg.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
