import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

it('adds cultivation history to an existing directory without changing local enterprise data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cultivation-upgrade-'))
  const pg = await postgresRuntimeFixture({ dir })
  try {
    pg.psql(['-c', `
      DROP TABLE business.mentoring_session, business.cultivation_application, business.cultivation_membership;
      INSERT INTO business.enterprise(id, name, name_norm) VALUES (5, '本地企业', '本地企业')`])
    pg.psql(['-f', 'upgrade/pg/2026-12-cultivation/apply.sql'])
    pg.psql(['-c', `
      INSERT INTO business.cultivation_membership(source_id, enterprise_id) VALUES (18446744073709551615, 5);
      INSERT INTO business.cultivation_application(source_id, enterprise_id, declare_year) VALUES (11, 5, 2026);
      INSERT INTO business.mentoring_session(source_id, application_id, round_number) VALUES (7, 11, 2)`])
    pg.psql(['-f', 'upgrade/pg/2026-12-cultivation/apply.sql'])
    expect(pg.psql(['-Atc', `
      SELECT e.name, m.source_id, a.declare_year, s.round_number
      FROM business.enterprise e JOIN business.cultivation_membership m ON m.enterprise_id = e.id
      JOIN business.cultivation_application a ON a.enterprise_id = e.id
      JOIN business.mentoring_session s ON s.application_id = a.source_id`]).trim()).toBe('本地企业|18446744073709551615|2026|2')
  } finally {
    pg.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
