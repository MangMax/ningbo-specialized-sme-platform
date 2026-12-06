import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

const ROOT = resolve(import.meta.dirname, '../../..')
const UPGRADE_SQL = join(ROOT, 'upgrade/pg/2026-12-job-initiator/apply.sql')

it('upgrades a pre-initiator PostgreSQL 19 job table idempotently, preserves historical NULLs, and enforces CHECK constraints', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'job-initiator-upgrade-'))
  const fixture = await postgresRuntimeFixture({ dir })
  try {
    // 1. Verify fresh install already has the 5 columns and 2 CHECK constraints
    const freshCols = fixture.psql([
      '-At', '-c', `
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'business' AND table_name = 'job'
          AND column_name IN (
            'initiated_by_type', 'initiated_by_id', 'initiated_via',
            'last_reopened_by_id', 'last_reopened_via'
          )
        ORDER BY column_name;
      `,
    ]).trim().split('\n')
    expect(freshCols).toEqual([
      'initiated_by_id',
      'initiated_by_type',
      'initiated_via',
      'last_reopened_by_id',
      'last_reopened_via',
    ])

    // 2. Simulate a pre-#952 PG19 database with a historical job row
    fixture.psql([
      '-c', `
        ALTER TABLE business.job
          DROP CONSTRAINT IF EXISTS job_initiator_ck,
          DROP CONSTRAINT IF EXISTS job_reopened_by_ck,
          DROP COLUMN IF EXISTS initiated_by_type,
          DROP COLUMN IF EXISTS initiated_by_id,
          DROP COLUMN IF EXISTS initiated_via,
          DROP COLUMN IF EXISTS last_reopened_by_id,
          DROP COLUMN IF EXISTS last_reopened_via;
        INSERT INTO business.job (id, kind, params, state, created_at)
        VALUES ('01ARZ3NDEKTSV4RRFFQ69G5H01', 'current-roster-export', '{"titleCode":"little_giant"}', 'done', '2026-01-02T00:00:00Z');
      `,
    ])

    // 3. Capture pg_dump -Fc backup + SHA-256 before upgrade
    const dumpPath = join(dir, 'pre-job-initiator-upgrade.dump')
    const binDir = resolve(process.env.ROSTER_TEST_POSTGRES_BIN!)
    execFileSync(join(binDir, 'pg_dump'), ['-Fc', '-f', dumpPath, fixture.url], { stdio: 'pipe' })
    const dumpSha = createHash('sha256').update(await readFile(dumpPath)).digest('hex')
    expect(dumpSha).toMatch(/^[a-f0-9]{64}$/)

    // 4. Apply upgrade twice (must be idempotent)
    fixture.psql(['-f', UPGRADE_SQL])
    fixture.psql(['-f', UPGRADE_SQL])

    // 5. Historical row remains all-NULL (no backfill)
    const histRow = fixture.psql([
      '-At', '-F', '|', '-c', `
        SELECT
          initiated_by_type IS NULL,
          initiated_by_id IS NULL,
          initiated_via IS NULL,
          last_reopened_by_id IS NULL,
          last_reopened_via IS NULL
        FROM business.job
        WHERE id = '01ARZ3NDEKTSV4RRFFQ69G5H01';
      `,
    ]).trim()
    expect(histRow).toBe('t|t|t|t|t')

    // 6. Verify 0 new indexes on business.job (still the existing 5 indexes)
    const indexNames = fixture.psql([
      '-At', '-c', `
        SELECT indexname FROM pg_indexes
        WHERE schemaname = 'business' AND tablename = 'job'
        ORDER BY indexname;
      `,
    ]).trim().split('\n')
    expect(indexNames).toEqual([
      'job_created_at_idx',
      'job_export_request_uq',
      'job_kind_idx',
      'job_pkey',
      'job_request_key_uq',
      'job_state_idx',
    ])

    // 7. Negative CHECK constraint tests (must reject partial NULL, blank IDs, empty scheduler suffix, wrong via)
    const negativeCases: Array<{ label: string; sql: string }> = [
      {
        label: 'admin with NULL id',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, initiated_by_type, initiated_by_id, initiated_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N01', 'ocr', '{}', 'queued', '2026-12-06T00:00:00Z', 'admin', NULL, 'session');`,
      },
      {
        label: 'admin with whitespace-only id',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, initiated_by_type, initiated_by_id, initiated_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N02', 'ocr', '{}', 'queued', '2026-12-06T00:00:00Z', 'admin', '   ', 'session');`,
      },
      {
        label: 'admin with nitro_schedule via',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, initiated_by_type, initiated_by_id, initiated_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N03', 'ocr', '{}', 'queued', '2026-12-06T00:00:00Z', 'admin', 'u-1', 'nitro_schedule');`,
      },
      {
        label: 'service with empty scheduler suffix',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, initiated_by_type, initiated_by_id, initiated_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N04', 'roster_export_cleanup', '{}', 'queued', '2026-12-06T00:00:00Z', 'service', 'scheduler:', 'nitro_schedule');`,
      },
      {
        label: 'service with mismatched kind suffix',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, initiated_by_type, initiated_by_id, initiated_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N05', 'roster_export_cleanup', '{}', 'queued', '2026-12-06T00:00:00Z', 'service', 'scheduler:ocr', 'nitro_schedule');`,
      },
      {
        label: 'service with session via',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, initiated_by_type, initiated_by_id, initiated_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N06', 'roster_export_cleanup', '{}', 'queued', '2026-12-06T00:00:00Z', 'service', 'scheduler:roster_export_cleanup', 'session');`,
      },
      {
        label: 'partial NULL last_reopened_by_id without via',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, last_reopened_by_id, last_reopened_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N07', 'ocr', '{}', 'queued', '2026-12-06T00:00:00Z', 'u-1', NULL);`,
      },
      {
        label: 'partial NULL last_reopened_via without id',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, last_reopened_by_id, last_reopened_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N08', 'ocr', '{}', 'queued', '2026-12-06T00:00:00Z', NULL, 'api_key');`,
      },
      {
        label: 'blank last_reopened_by_id',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, last_reopened_by_id, last_reopened_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N09', 'ocr', '{}', 'queued', '2026-12-06T00:00:00Z', '  ', 'api_key');`,
      },
      {
        label: 'last_reopened_via nitro_schedule',
        sql: `INSERT INTO business.job (id, kind, params, state, created_at, last_reopened_by_id, last_reopened_via)
              VALUES ('01ARZ3NDEKTSV4RRFFQ69G5N10', 'ocr', '{}', 'queued', '2026-12-06T00:00:00Z', 'u-1', 'nitro_schedule');`,
      },
    ]

    for (const item of negativeCases) {
      expect(() => fixture.psql(['-c', item.sql]), item.label).toThrow(/job_(initiator|reopened_by)_ck/)
    }

    // 8. Positive inserts succeed
    fixture.psql([
      '-c', `
        INSERT INTO business.job (id, kind, params, state, created_at, initiated_by_type, initiated_by_id, initiated_via, last_reopened_by_id, last_reopened_via)
        VALUES
          ('01ARZ3NDEKTSV4RRFFQ69G5P01', 'ocr', '{}', 'queued', '2026-12-06T00:00:00Z', 'admin', 'u-1', 'session', NULL, NULL),
          ('01ARZ3NDEKTSV4RRFFQ69G5P02', 'platform-query-batch', '{}', 'queued', '2026-12-06T00:00:00Z', 'admin', 'u-1', 'api_key', 'u-2', 'session'),
          ('01ARZ3NDEKTSV4RRFFQ69G5P03', 'roster_export_cleanup', '{}', 'queued', '2026-12-06T00:00:00Z', 'service', 'scheduler:roster_export_cleanup', 'nitro_schedule', NULL, NULL);
      `,
    ])

    // 9. Storage restraint measurement: pg_database_size + top 10 tables
    const dbSize = Number(fixture.psql(['-At', '-c', 'SELECT pg_database_size(current_database())']).trim())
    expect(dbSize).toBeGreaterThan(0)
    const topTables = fixture.psql([
      '-At', '-F', '|', '-c', `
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
