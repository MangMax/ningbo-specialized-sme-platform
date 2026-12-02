import { capturedTool } from '../../support/mcp-definition'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { closePostgresDirectoryDb, usePostgresDirectoryDb } from '../../../db/postgresql/client'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { decisionCommand102 } from '../../../layers/sme-roster/server/utils/decision-lifecycle/contract'

// Only the framework registration shell is replaced; the exported tool handler,
// parser, error mapping, output redaction and PostgreSQL remain real.
vi.mock('../../../layers/core/server/utils/define-application-mcp-tool', () => import('../../support/mcp-definition'))
const dir = mkdtempSync(join(tmpdir(), 'decision-102-handler-'))
let postgres: Awaited<ReturnType<typeof postgresRuntimeFixture>> | undefined
let handler: ReturnType<typeof capturedTool>['handler']
beforeAll(async () => {
  postgres = await postgresRuntimeFixture({ dir })
  vi.stubEnv('NUXT_POSTGRES_DIRECTORY_URL', postgres.url)
  vi.stubEnv('NUXT_DB_READONLY', '0')
  vi.stubGlobal('useRuntimeConfig', () => ({ apiToken: '', mcpToken: '' }))
  handler = capturedTool((await import('../../../layers/sme-roster/server/mcp/tools/save_difference_decision')).default).handler
}, 30_000)
afterAll(async () => {
  await closePostgresDirectoryDb()
  postgres?.close()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  rmSync(dir, { recursive: true, force: true })
})

it.each([
  { case: 'maintain-without-reviewed-evidence', action: 'maintain', includeDecision: false },
  { case: 'replace-without-decision', action: 'replace', includeDecision: false },
  { case: 'withdraw-with-decision', action: 'withdraw', includeDecision: true },
])('maps shape-valid semantic tool errors to invalid_request: $case', async ({ case: key, action, includeDecision }) => {
  const input = {
    enterpriseId: 1, titleCode: 'specialized_sme', direction: 'missing_in_miit', action,
    expectedCurrentId: null, idempotencyKey: key, actor: { type: 'agent', id: 'synthetic-agent' },
    basis: 'synthetic basis', ruleVersion: 'synthetic-rule', effectiveAt: '2026-10-19T00:00:00Z',
    ...(includeDecision ? { decision: { status: 'needs_review', measureCode: 'manual_review', verificationStatus: 'pending' } } : {}),
  }
  const shapeParsed = z.object(decisionCommand102.shape).parse(input)
  const result = await handler({ ...shapeParsed, decision: shapeParsed.decision, reviewedEvidence: shapeParsed.reviewedEvidence }) as { isError: boolean; content: Array<{ text: string }> }
  expect(result.isError).toBe(true)
  expect(JSON.parse(result.content[0]!.text)).toEqual({ error: { code: 'invalid_request', message: 'Invalid decision request; see decision-lifecycle contract' } })
  const db = usePostgresDirectoryDb()
  expect((await db.execute(sql`select count(*)::int as n from difference_reason`)).rows).toEqual([{ n: 0 }])
  expect((await db.execute(sql`select count(*)::int as n from import_batch`)).rows).toEqual([{ n: 0 }])
})
