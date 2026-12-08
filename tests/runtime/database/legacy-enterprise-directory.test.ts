import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { expect, it } from 'vitest'
import { readPostgresEnterpriseDetails } from '../../../layers/core/server/utils/enterprise-directory-postgres'
import { updateLegacyEnterpriseDirectory } from '../../../layers/core/server/utils/legacy-enterprise-directory'
import type { LegacyEnterpriseRow } from '../../../layers/core/server/utils/jobs/legacy-enterprise-source'
import { postgresFixturePool, postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

function sourceRow(credit_code: string | null, fields: Partial<LegacyEnterpriseRow> = {}): LegacyEnterpriseRow {
  return { credit_code, enterprise_name: null, registered_place: '源地址一号', county: null, region: null, industry_code: null, ...fields }
}

it.skipIf(!process.env.ROSTER_TEST_POSTGRES_BIN)('syncs unique credit-code matches and preserves local details through replay and source changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'directory-pull-'))
  try {
    const fixture = await postgresRuntimeFixture({ dir })
    const connection = postgresFixturePool({ connectionString: fixture.url, options: '-c search_path=business,public' })
    try {
      const { pool } = connection
      const db = drizzle(pool)
      await pool.query(`
        INSERT INTO business.enterprise (name, name_norm, uscc_norm) VALUES
          ('同步原名', '同步原名', '91330200000000000E'),
          ('多个候选一', '多个候选一', '91330200000000002L'),
          ('多个候选二', '多个候选二', '９１３３０２００００００００００２Ｌ'),
          ('源无本地企业', '源无本地企业', '91330200000000003P'),
          ('重复来源企业', '重复来源企业', '91330200000000004T');
        INSERT INTO business.enterprise_address VALUES (1, 'operating', '本地经营地址'), (4, 'registered', '本地注册地址');
        INSERT INTO business.enterprise_alias (enterprise_id, name, name_norm, source_kind, verification_status, note, created_at)
          VALUES (1, '本地别名', '本地别名', 'manual', 'confirmed', '本地备注', '2026-01-01');
        INSERT INTO business.enterprise_region (code, name, parent_code, level)
          VALUES ('339999', '合成区', NULL, 2), ('339999001', '合成街道', '339999', 3);
        INSERT INTO business.enterprise_industry (code, input_id, name, level)
          VALUES ('9911', 'synthetic-9911', '合成行业', 3);
      `)
      const good = sourceRow(' ９１３３０２00000000000Ｅ ', {
        enterprise_name: '同步新名', county: '合成区', region: '合成街道', industry_code: '9911',
      })
      const pending = [
        sourceRow(null, { enterprise_name: '同步原名' }),
        sourceRow('91330200000000000F'),
        sourceRow('91330200000000002L'),
        sourceRow('91330200000000004T'),
        sourceRow('９１３３０２００００００００００４Ｔ'),
        sourceRow('91330200000000005X'),
      ]
      const pull = (rows: LegacyEnterpriseRow[]) => db.transaction(tx => updateLegacyEnterpriseDirectory(tx, rows, {
        jobId: crypto.randomUUID(), adminId: 'synthetic-admin', checkCancelled: async () => {},
      }))

      expect(await pull([good, ...pending])).toEqual({ updated: 1, pending: 6, fieldIssues: 0 })
      const first = await readPostgresEnterpriseDetails(db, 1)
      expect(first).toMatchObject({
        name: '同步新名', uscc: '91330200000000000E', districtCode: '339999', townshipCode: '339999001',
        industryCode: '9911', registeredAddress: '源地址一号', operatingAddress: '本地经营地址',
      })
      expect(await pull([good, ...pending])).toEqual({ updated: 0, pending: 6, fieldIssues: 0 })
      expect(await readPostgresEnterpriseDetails(db, 1)).toEqual(first)
      expect(await pull([{ ...good, registered_place: '源地址二号', county: '脏值', industry_code: '未核准' }, ...pending]))
        .toEqual({ updated: 1, pending: 6, fieldIssues: 1 })
      expect(await readPostgresEnterpriseDetails(db, 1)).toEqual({
        ...first, revision: first!.revision + 1, registeredAddress: '源地址二号',
      })
      expect(await readPostgresEnterpriseDetails(db, 4)).toMatchObject({ registeredAddress: '本地注册地址' })
      expect((await pool.query('SELECT id FROM business.enterprise ORDER BY id')).rows.map(({ id }) => id))
        .toEqual(['1', '2', '3', '4', '5'])
      expect((await pool.query('SELECT enterprise_id, address FROM business.enterprise_address ORDER BY enterprise_id, kind')).rows)
        .toEqual([{ enterprise_id: '1', address: '本地经营地址' }, { enterprise_id: '1', address: '源地址二号' },
          { enterprise_id: '4', address: '本地注册地址' }])
      expect((await pool.query('SELECT name, note FROM business.enterprise_alias ORDER BY id')).rows)
        .toEqual([{ name: '本地别名', note: '本地备注' }, { name: '同步原名', note: expect.any(String) }])
    } finally {
      await connection.close()
      fixture.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 30_000)
