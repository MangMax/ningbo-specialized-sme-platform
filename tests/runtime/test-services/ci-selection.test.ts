import { expect, it } from 'vitest'
import { selectBusinessTests } from '../../../scripts/select-business-tests.mjs'
import { filesForGroup, inventory, matrices } from '../../../scripts/business-test-groups.mjs'

it('selects the owning business for a test without running unrelated groups', () => {
  const result = selectBusinessTests(['tests/logging/core/foundation.test.ts'])
  expect(result.full).toBe(false)
  expect(result.native).toMatchObject([{ business: '日志 · 审计' }])
  expect(result.app.map(row => row.suite)).toEqual(['日志 · 审计'])
  expect(result.upgrade).toBe(false)
})

it('keeps qualification coverage across the three process suites even for a single owner edit', () => {
  const result = selectBusinessTests(['tests/roster/platform-qualification/facts.test.ts'])
  expect(result.full).toBe(false)
  expect(result.native).toMatchObject([{ business: '名录 · 资格与认定读取' }])
  expect(result.app.map(row => row.group).sort()).toEqual([
    '应用进程 · 名录 · 当前资格', '应用进程 · 名录 · 认定读取', '应用进程 · 名录 · 小巨人',
  ].sort())
  const files = result.app.flatMap(row => filesForGroup(row.group).map(test => test.file))
  expect(files.sort()).toEqual(inventory().filter(row => row.business === '名录 · 资格与认定读取' && row.project === 'app').map(row => row.file))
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
  expect(mixed.app.filter(row => row.suite === '日志 · 审计')).toHaveLength(1)
  expect(mixed.app.some(row => row.suite === '名录 · 企业台账与年度流程')).toBe(true)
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

it('balances related process suites without omitting tests from a shared business', () => {
  const ocr = selectBusinessTests(['tests/files/ocr/publication.app.test.ts'])
  expect(ocr.app).toHaveLength(2)
  const evidence = selectBusinessTests(['tests/roster/imports/postgresql-receipt-compaction.upgrade.test.ts'])
  expect(evidence.native).toHaveLength(2)
  expect(evidence.app).toHaveLength(1)
  expect(evidence.native.flatMap(row => filesForGroup(row.group).map(file => file.file)))
    .toContain('tests/roster/imports/postgresql-receipt-compaction.upgrade.test.ts')
})

it('only combines light platform jobs during full runs and excludes upgrades on ordinary edits', () => {
  const declarations = selectBusinessTests(['tests/platform/declarations/declare-kind.http.app.test.ts'])
  const queries = selectBusinessTests(['tests/platform/queries/query-coverage.http.app.test.ts'])
  expect(declarations.app).not.toEqual(queries.app)
  expect(queries.app).toHaveLength(1)
  expect(queries.native.flatMap(row => filesForGroup(row.group)).some(row => row.project === 'upgrade')).toBe(false)
  const paths = queries.app.flatMap(row => filesForGroup(row.group).map(file => file.file))
  expect(paths).toContain('tests/platform/queries/query-coverage.http.app.test.ts')
  expect(paths).not.toContain('tests/platform/declarations/declare-kind.http.app.test.ts')
  const full = selectBusinessTests([], 'push')
  const combined = full.app.find(row => row.suite === '平台 · 申报办理与采集回放')!
  const all = filesForGroup(combined.group).map(row => row.file)
  expect(all).toContain('tests/platform/queries/query-coverage.http.app.test.ts')
  expect(all).toContain('tests/platform/declarations/declare-kind.http.app.test.ts')
})

it('separates database and authentication setup from infrastructure, and title downloads from workbook rules', () => {
  const { native, app } = selectBusinessTests([], 'push')
  const plan = inventory()
  const suites = new Map([...native, ...app].flatMap(group =>
    filesForGroup(group.group, plan).map(row => [row.file, group.group] as const)))
  const auth = 'tests/runtime/auth/admin-auth-runtime.test.ts'
  const cleanup = 'tests/runtime/test-services/isolated-service-cleanup.test.ts'
  const download = 'tests/roster/current-export/innovative-sme.http.app.test.ts'
  const eligibility = 'tests/roster/current-export/source-identity-eligibility.http.app.test.ts'
  for (const path of [auth, cleanup, download, eligibility]) expect(suites.has(path), path).toBe(true)
  expect(suites.get(auth)).not.toBe(suites.get(cleanup))
  expect(suites.get(download)).not.toBe(suites.get(eligibility))
  expect(native.length + app.length).toBeLessThanOrEqual(32)
})
