import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

export function businessDigest(runtime: Awaited<ReturnType<typeof postgresRuntimeFixture>>) {
  const bytes = execFileSync(join(runtime.env.NUXT_POSTGRES_BIN, 'pg_dump'), [
    '--schema=business', '--data-only', '--sequence-data', '--no-owner', '--no-privileges',
    '--exclude-table-data=business.auth_api_key',
    '--restrict-key=FixtureBusinessDigest', '--dbname=' + runtime.url,
  ], { stdio: 'pipe' })
  // Key verification updates usage counters even for a read-only request.
  const keyDefinitions = execFileSync(join(runtime.env.NUXT_POSTGRES_BIN, 'psql'), [
    '-XAt', '--dbname=' + runtime.url, '-c',
    "SELECT to_jsonb(k) - ARRAY['request_count','last_request','updated_at'] FROM business.auth_api_key k ORDER BY id",
  ])
  return createHash('sha256').update(bytes).update(keyDefinitions).digest('hex')
}
