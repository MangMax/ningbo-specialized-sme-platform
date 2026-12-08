import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')
const UPGRADE_SQL = join(ROOT, 'upgrade/pg/2026-12-admin-auth/apply.sql')

it('upgrades a pre-auth PostgreSQL 19 database idempotently without turning historical operators into admins', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'admin-auth-upgrade-'))
  const fixture = await postgresRuntimeFixture({ dir })
  try {
    // Simulate a pre-#948 PG19 database with historical enterprise & operator audit data
    fixture.psql([
      '-c', `
        DROP TABLE IF EXISTS
          business.auth_api_key,
          business.auth_verification,
          business.auth_account,
          business.auth_session,
          business.auth_user;
        INSERT INTO business.enterprise_profile_audit (
          enterprise_id, idempotency_key, request_hash, before_version, after_version,
          before, after, actor, basis, created_at
        )
        VALUES (
          1, 'hist-idem-1', 'hist-hash-1', '1', '2',
          '{}', '{}', '{"type":"user","id":"历史经办人张三"}', '历史导入', '2026-01-02T00:00:00Z'
        );
      `,
    ])

    // Capture pg_dump -Fc backup + SHA-256 before upgrade
    const dumpPath = join(dir, 'pre-auth-upgrade.dump')
    const binDir = resolve(process.env.ROSTER_TEST_POSTGRES_BIN!)
    execFileSync(join(binDir, 'pg_dump'), ['-Fc', '-f', dumpPath, fixture.url], { stdio: 'pipe' })
    const dumpBytes = await readFile(dumpPath)
    const dumpSha = createHash('sha256').update(dumpBytes).digest('hex')
    expect(dumpSha).toMatch(/^[a-f0-9]{64}$/)

    // Apply upgrade twice (must be idempotent)
    fixture.psql(['-f', UPGRADE_SQL])
    fixture.psql(['-f', UPGRADE_SQL])

    // Verify all 5 auth tables exist and zero auth_user rows were created from historical operators
    const tableCounts = fixture.psql([
      '-At', '-F', '|',
      '-c', `
        SELECT table_name, COUNT(*)
        FROM information_schema.columns
        WHERE table_schema = 'business' AND table_name LIKE 'auth_%'
        GROUP BY table_name
        ORDER BY table_name;
      `,
    ]).trim().split('\n')
    expect(tableCounts).toEqual([
      'auth_account|13',
      'auth_api_key|22',
      'auth_session|8',
      'auth_user|9',
      'auth_verification|6',
    ])

    const userCount = fixture.psql(['-At', '-c', 'SELECT COUNT(*) FROM business.auth_user']).trim()
    expect(userCount).toBe('0')

    const historicalActor = fixture.psql(['-At', '-c', 'SELECT actor FROM business.enterprise_profile_audit']).trim()
    expect(historicalActor).toBe('{"type":"user","id":"历史经办人张三"}')

    // Storage restraint measurement: pg_database_size + top 10 tables
    const dbSize = Number(fixture.psql(['-At', '-c', 'SELECT pg_database_size(current_database())']).trim())
    expect(dbSize).toBeGreaterThan(0)
    const topTables = fixture.psql([
      '-At', '-F', '|',
      '-c', `
        SELECT n.nspname || '.' || c.relname, pg_total_relation_size(c.oid)
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND n.nspname IN ('business', 'runtime_logs')
        ORDER BY pg_total_relation_size(c.oid) DESC, c.relname ASC
        LIMIT 10;
      `,
    ]).trim().split('\n')
    expect(topTables.length).toBe(10)
  } finally {
    fixture.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)

it('upgrades existing administrators without granting eligibility and preserves a later grant on replay', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'admin-account-management-upgrade-'))
  const fixture = await postgresRuntimeFixture({ dir })
  try {
    fixture.psql(['-c', `
      DROP TRIGGER auth_session_active_owner ON business.auth_session;
      DROP TRIGGER auth_api_key_active_owner ON business.auth_api_key;
      DROP FUNCTION business.require_active_auth_owner();
      ALTER TABLE business.auth_user DROP COLUMN account_manager;
      INSERT INTO business.auth_user (id, name, email, created_at, updated_at, role, banned)
      VALUES ('existing-admin', '合成管理员', 'admin@example.com', now(), now(), 'admin', true);
    `])
    const migration = join(ROOT, 'upgrade/pg/2026-12-admin-account-management/apply.sql')
    fixture.psql(['-f', migration])
    const permissions = () => fixture.psql(['-At', '-c',
      "SELECT banned, account_manager FROM business.auth_user WHERE id = 'existing-admin'"]).trim()
    expect(permissions()).toBe('t|f')
    fixture.psql(['-c', "UPDATE business.auth_user SET account_manager = true WHERE id = 'existing-admin'"])
    fixture.psql(['-f', migration])
    expect(permissions()).toBe('t|t')
  } finally {
    fixture.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)
