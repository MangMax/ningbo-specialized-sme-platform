import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

it('checks installed modules with the deployment roles and rejects a partial upgrade without repairing it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-preflight-'))
  const pg = await postgresRuntimeFixture({ dir })
  const role = (username: string) => {
    const url = new URL(pg.url)
    url.username = username
    return url.href
  }
  const deploy = () => spawnSync(process.execPath, ['scripts/postgresql-preflight.mjs'], {
    encoding: 'utf8',
    env: {
      ...pg.env,
      NUXT_POSTGRES_DIRECTORY_URL: role('directory_reader'),
      NUXT_POSTGRES_AUTH_URL: role('auth_reader'),
      NUXT_POSTGRES_LOG_URL: role('log_reader'),
      NUXT_POSTGRES_LOG_SCHEMA: 'custom_logs',
      NUXT_DB_READONLY: '1',
    },
  })
  const sql = (query: string) => pg.psql(['-Atc', query]).trim()
  try {
    sql(`
      ALTER SCHEMA runtime_logs RENAME TO custom_logs;
      CREATE ROLE directory_reader LOGIN;
      CREATE ROLE auth_reader LOGIN;
      CREATE ROLE log_reader LOGIN;
      GRANT USAGE ON SCHEMA business TO directory_reader, auth_reader;
      GRANT SELECT ON ALL TABLES IN SCHEMA business TO directory_reader;
      REVOKE SELECT ON business.auth_account FROM directory_reader;
      GRANT SELECT, INSERT, UPDATE, DELETE ON business.auth_account, business.auth_user, business.auth_session,
        business.auth_api_key, business.auth_verification TO auth_reader;
      GRANT USAGE ON SCHEMA custom_logs TO log_reader;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA custom_logs TO log_reader;
      GRANT USAGE ON ALL SEQUENCES IN SCHEMA custom_logs TO log_reader;
    `)
    const ready = deploy()
    expect(ready.status, ready.stderr).toBe(0)
    for (const module of ['core', 'sme-roster', 'lead-lists', 'economic-indicators', 'cultivation', 'enterprise-history']) {
      expect(ready.stdout).toContain(module)
    }

    sql('ALTER TABLE business.enterprise_indicator_value RENAME source_row_id TO old_row_id')
    const missing = deploy()
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain('economic-indicators')
    expect(missing.stderr).toContain('source_row_id')
    sql('ALTER TABLE business.enterprise_indicator_value RENAME old_row_id TO source_row_id')

    for (const [table, user] of [
      ['business.enterprise_transfer', 'directory_reader'],
      ['business.auth_user', 'auth_reader'],
      ['custom_logs.log_events', 'log_reader'],
    ]) {
      sql(`REVOKE SELECT ON ${table} FROM ${user}`)
      const denied = deploy()
      expect(denied.status).toBe(1)
      expect(denied.stderr).toContain(table)
      expect(denied.stderr).toContain('42501')
      sql(`GRANT SELECT ON ${table} TO ${user}`)
    }
    expect(sql('SELECT count(*) FROM custom_logs.log_events')).toBe('0')
  } finally {
    pg.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 30_000)
