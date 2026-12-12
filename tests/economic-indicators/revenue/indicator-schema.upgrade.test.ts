import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

it('preserves an adopted revenue value when adding calculation provenance', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'indicator-upgrade-'))
  const pg = await postgresRuntimeFixture({ dir })
  try {
    pg.psql(['-c', 'DROP TABLE business.enterprise_indicator_adoption, business.enterprise_indicator_value'])
    pg.psql(['-f', 'upgrade/pg/2026-12-economic-indicators/apply.sql'])
    pg.psql(['-c', `SET search_path TO business, public;
      INSERT INTO enterprise(id,name,name_norm) VALUES (801,'甲','甲');
      INSERT INTO enterprise_indicator_value(id,enterprise_id,metric,year,basis,unit,amount,material,locator)
        VALUES (71,801,'revenue',2025,'实绩','万元',0,'年报','B2');
      INSERT INTO enterprise_indicator_adoption(enterprise_id,metric,year,basis,value_id,actor,reason)
        VALUES (801,'revenue',2025,'实绩',71,'经办','年报确认');`])
    pg.psql(['-f', 'upgrade/pg/2026-12-indicator-calculation/apply.sql'])
    pg.psql(['-f', 'upgrade/pg/2026-12-indicator-source/apply.sql'])
    expect(pg.psql(['-Atc', `SELECT a.value_id, v.amount, v.unit, v.locator,
      num_nonnulls(v.source_row_id,v.source_uscc,v.formula,v.numerator_id,v.denominator_id,v.unavailable_reason)
      FROM business.enterprise_indicator_adoption a
      JOIN business.enterprise_indicator_value v ON v.id=a.value_id WHERE a.is_current`]).trim()).toBe('71|0|万元|B2|0')
  } finally {
    pg.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60000)
