import { expect, it } from 'vitest'
import { selectBusinessTests } from '../../../scripts/select-business-tests.mjs'
import { filesForGroup, inventory, matrices } from '../../../scripts/business-test-groups.mjs'

it('selects the owning business for a test without running unrelated groups', () => {
  const result = selectBusinessTests(['tests/logging/core/foundation.test.ts'])
  expect(result.full).toBe(false)
  expect(result.native).toMatchObject([{ business: '日志 · 审计' }])
  expect(result.app.map(row => row.business)).toEqual(['日志 · 审计'])
  expect(result.upgrade).toBe(false)
})

it('keeps platform qualification facts in the existing qualification business group', () => {
  const result = selectBusinessTests(['tests/roster/platform-qualification/facts.test.ts'])
  expect(result.full).toBe(false)
  expect(result.native).toMatchObject([{ business: '名录 · 资格与认定读取' }])
  expect(result.app.map(row => row.business)).toEqual(['名录 · 资格与认定读取'])
})

it.each([
  'tests/files/segments/postgres-source-boundaries.http.test.ts',
  'tests/roster/comparison/enterprise-title-antijoin.test.ts',
  'tests/roster/enterprise-read/research-postgres.http.test.ts',
  'layers/sme-roster/server/api/files/[id]/segments.get.ts',
  'layers/sme-roster/server/api/export.get.ts',
])('requires PostgreSQL endpoint coverage when %s changes', (path) => {
  const result = selectBusinessTests([path])
  const selected = result.native.flatMap(group => filesForGroup(group.group).map(row => row.file))
  if (path.startsWith('tests/')) expect(selected).toContain(path)
  else expect(result.full).toBe(true)
})

it('keeps shared qualification consumers and unknown or deleted paths in full coverage', () => {
  for (const path of ['layers/sme-roster/lib/roster/qualification-cycles.ts', 'db/postgresql/ledger-tables.ts', 'tests/support/new-helper.ts', 'layers/sme-roster/server/api/roster/deleted.get.ts', 'new-module.ts', 'pnpm-lock.yaml']) {
    const result = selectBusinessTests([path])
    expect(result.full, path).toBe(true)
    expect(result.native).toEqual(matrices(true).native)
    expect(result.watcher).toBe(true)
  }
})

it('keeps full coverage on main, nightly and manual runs even with no changed paths', () => {
  for (const event of ['push', 'schedule', 'workflow_dispatch']) {
    const result = selectBusinessTests([], event)
    expect(result.native).toEqual(matrices(true).native)
    expect(result.app.length).toBe(matrices(true).app.length + 1)
    expect(result.skipped).toEqual([])
  }
})

it('leaves documentation-only PR test matrices empty and unions separate business edits', () => {
  const docs = selectBusinessTests(['docs/agents/testing.md'])
  expect(docs.native).toEqual([])
  expect(docs.app).toEqual([])
  const mixed = selectBusinessTests(['tests/logging/core/foundation.test.ts', 'tests/roster/ledger/filters.test.ts'])
  expect(mixed.app.filter(row => row.business === '日志 · 审计')).toHaveLength(1)
  expect(mixed.app.some(row => row.business === '名录 · 企业台账与年度流程')).toBe(true)
})

it.each(['README-tools.ts', 'docs/helper.ts', 'docs/adr/decision.md'])('treats %s conservatively', path => {
  expect(selectBusinessTests([path]).full).toBe(true)
})

it('runs each file in the full matrix once, with a dedicated watcher', () => {
  const result = selectBusinessTests([], 'workflow_dispatch')
  const rows = inventory()
  const files = [...result.native, ...result.app].flatMap(row => filesForGroup(row.group, rows).map(r => r.file))
  expect(files.sort()).toEqual(inventory().map(r => r.file))
})

it('selects container acceptance for deployment inputs and full release runs', () => {
  for (const path of ['Dockerfile', 'compose.yaml', 'pnpm-lock.yaml', 'scripts/check-postgresql.mjs',
    'db/postgresql/bootstrap.sql', 'upgrade/pg/update/apply.sql', 'layers/cultivation/server/tables.ts',
    'layers/sme-roster/lib/platform/postgres-batch-segment-table.ts', 'layers/core/lib/core/manifest.ts',
    'layers/core/server/utils/auth-options.ts']) {
    expect(selectBusinessTests([path]).deployment, path).toBe(true)
  }
  expect(selectBusinessTests(['docs/agents/testing.md']).deployment).toBe(false)
  expect(selectBusinessTests(['tests/roster/imports/import-discovery.test.ts']).deployment).toBe(false)
  expect(selectBusinessTests([], 'workflow_dispatch').deployment).toBe(true)
})
