import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/node-postgres'
import { expect, it } from 'vitest'
import { postgresFixturePool, postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { appendPostgresLeadSources, registerPostgresLeadVersion } from '../../../layers/lead-lists/server/utils/postgres-versions'

it.each([false, true])('preserves originals, reviewed rows, source links and replay (pending job upgrade %s)', async (pendingJobUpgrade) => {
  const dir = mkdtempSync(join(tmpdir(), 'lead-upgrade-'))
  const pg = await postgresRuntimeFixture({ dir })
  const connection = postgresFixturePool({ connectionString: pg.url, options: '-c search_path=business,public' })
  const db = drizzle(connection.pool)
  const sql = (query: string) => pg.psql(['-At', '-c', 'SET search_path TO business,public; ' + query]).trim().split('\n').slice(1)
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')
  try {
    writeFileSync(join(dir, 'a.csv'), 'a')
    writeFileSync(join(dir, 'b.csv'), 'b')
    // Restore the previously supported single-file constraints before seeding a valid collision.
    const unique = pg.psql(['-Atc', "SELECT conname FROM pg_constraint WHERE conrelid='business.lead_list_version'::regclass AND contype='u'"]).trim()
    sql(`
      ALTER TABLE lead_list_row DROP COLUMN source_id, ADD UNIQUE (version_id,row_number);
      DROP TABLE lead_list_version_source;
      ALTER TABLE lead_list_version DROP CONSTRAINT "${unique}",
        ADD COLUMN file_id bigint NOT NULL REFERENCES stored_file(id), ADD COLUMN file_sha256 text NOT NULL,
        ADD UNIQUE (series,channel_code,list_type_code,acquired_on,file_id);
      CREATE INDEX lead_list_version_file_idx ON lead_list_version(file_id);
      INSERT INTO stored_file(id,rel_path,filename,ext,sha256,bytes,created_at) VALUES
        (31,'a.csv','a.csv','csv','${sha('a')}',1,'2026-01-01'),(32,'b.csv','b.csv','csv','${sha('b')}',1,'2026-01-02');
      INSERT INTO lead_list_version (id,series,channel_code,list_type_code,acquired_on,request_hash,created_at,file_id,file_sha256) VALUES
        (10,'走访','research','lead','2026-01-01','old-a','2026-01-02',31,'${sha('a')}'),
        (20,'走访','research','lead','2026-01-01','old-b','2026-01-03',32,'${sha('b')}');
      INSERT INTO enterprise(id,name,name_norm) VALUES (11,'甲','甲');
      INSERT INTO lead_list_row(id,version_id,row_number,name,enterprise_id,review_hash,review_basis)
        VALUES (101,10,1,'甲',11,'核对哈希','核对依据'),(102,20,1,'乙',null,null,null);
      INSERT INTO enterprise_source(id,module,business_table,version_key,channel_code,list_type_code,series,file_id,sha256)
        VALUES(88,'lead-lists','lead_list_version','10','research','lead','走访',31,'${sha('a')}');
      INSERT INTO enterprise_source_link VALUES (11,88);
      INSERT INTO job(id,kind,params,state,result,created_at) VALUES
        ('old-job','lead-lists-version-export','{"versionId":20}','done','{"versionId":20,"rowCount":1}','2026-01-04');
      INSERT INTO lead_list_export VALUES ('old-job',20,'历史 CSV');
    `)
    if (pendingJobUpgrade) sql('ALTER TABLE job RENAME initiated_by_type TO previous_initiator')
    const migrate = () => pg.psql(['-f', 'upgrade/pg/2026-12-lead-list-sources/apply.sql'])
    migrate()
    migrate()
    expect(sql("SELECT obj_description('lead_list_version_source'::regclass)")).toEqual(['同一期名单分批收到的原件。'])
    expect(sql('SELECT id,version_id,file_id,source_label,acquired_on FROM lead_list_version_source ORDER BY id')).toEqual([
      '1|10|31||2026-01-01', '2|10|32||2026-01-01',
    ])
    expect(sql('SELECT id,version_id,source_id,row_number,enterprise_id,review_hash,review_basis FROM lead_list_row ORDER BY id'))
      .toEqual(['101|10|1|1|11|核对哈希|核对依据', '102|10|2|1|||'])
    expect(sql('SELECT s.id,s.business_table,s.version_key,l.enterprise_id FROM enterprise_source s JOIN enterprise_source_link l ON l.source_id=s.id'))
      .toEqual(['88|lead_list_version_source|1|11'])
    expect(sql("SELECT e.version_id,e.content,j.params::jsonb->>'versionId',j.result::jsonb->>'versionId' FROM lead_list_export e JOIN job j ON j.id=e.job_id"))
      .toEqual(['10|历史 CSV|10|10'])
    expect(await registerPostgresLeadVersion(db, dir, { series: '走访', channel: 'research', listType: 'lead',
      acquiredOn: '2026-01-01', sources: [{ fileId: 31, rows: [{ rowNumber: 1, name: '甲' }] }] })).toEqual({ id: 10, created: false })
    expect(await appendPostgresLeadSources(db, dir, 10, [{ fileId: 32, acquiredOn: '2026-01-01', rows: [{ rowNumber: 1, name: '乙' }] }]))
      .toEqual({ id: 10, sources: [{ fileId: 32, id: 2 }] })
    const bytes = Number(sql('SELECT pg_database_size(current_database())')[0])
    const largest = sql(`SELECT schemaname||'.'||relname,pg_total_relation_size(relid) FROM pg_stat_user_tables
      ORDER BY pg_total_relation_size(relid) DESC,schemaname,relname LIMIT 10`)
    expect(bytes).toBeGreaterThan(0)
    expect(largest).toHaveLength(10)
    console.info('Migrated fixture database bytes', bytes, 'Top 10 tables (bytes)', largest)
  } finally {
    await connection.close()
    pg.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
