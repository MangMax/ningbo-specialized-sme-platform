import { capturedTool } from '../../support/mcp-definition'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { createError } from 'h3'
const f = vi.hoisted(() => ({ execute: vi.fn(), log: vi.fn(), failure: vi.fn() }))
vi.mock('../../../layers/core/server/utils/define-application-mcp-tool', () => import('../../support/mcp-definition'))
vi.mock('../../../layers/sme-roster/server/utils/roster-mixed-import-postgres', () => ({ runPostgresMixedImport: f.execute }))
vi.mock('../../../layers/core/lib/logging', async importOriginal => ({
  ...await importOriginal<typeof import('../../../layers/core/lib/logging')>(),
  appLog: f.log,
}))
vi.mock('../../../layers/sme-roster/server/utils/roster-import-logging', () => ({ logImportFailure: f.failure }))
import preflightTool from '../../../layers/sme-roster/server/mcp/tools/preflight_roster_batch'
import commitTool from '../../../layers/sme-roster/server/mcp/tools/save_roster_batch'
import { MCP_TOOL_AUTH_POLICIES } from '../../../server/mcp-access-policy'
import { ImportReceiptError } from '../../../layers/sme-roster/server/utils/import-receipt-model'
const actor = { type: 'admin', id: 'fixture-admin-u1', via: 'api_key' }
const input = { idempotencyKey: 'fixture-180', sourceKind: 'platform_export', sourceIdentity: 'fixture180', payload: { exportSnapshot: {} } }
beforeEach(() => { vi.clearAllMocks(); f.execute.mockResolvedValue({ status: 'preflight' }); vi.stubGlobal('createError', createError); vi.stubGlobal('useRuntimeConfig', () => ({ filesDir: '/fixture' })) })
afterEach(() => vi.unstubAllGlobals())
const preflight = capturedTool(preflightTool), commit = capturedTool(commitTool)
const tools = [['preflight', preflight], ['commit', commit]] as const
it('retains distinct tool schemas and requires business:write on both preflight and commit', () => {
  expect(preflight.name).toBe('preflight_roster_batch'); expect(commit.name).toBe('save_roster_batch')
  expect(MCP_TOOL_AUTH_POLICIES[preflight.name as keyof typeof MCP_TOOL_AUTH_POLICIES]).toEqual({ kind: 'static', requirement: { surface: 'mcp', permission: 'business:write' } })
  expect(MCP_TOOL_AUTH_POLICIES[commit.name as keyof typeof MCP_TOOL_AUTH_POLICIES]).toEqual({ kind: 'static', requirement: { surface: 'mcp', permission: 'business:write' } })
  expect(preflight.annotations?.readOnlyHint).toBe(true); expect(commit.annotations?.readOnlyHint).toBe(false)
  expect(Object.keys(preflight.inputSchema.shape)).toEqual(['idempotencyKey', 'sourceKind', 'sourceIdentity', 'sourceSha256', 'payload'])
  expect(Object.keys(commit.inputSchema.shape)).toEqual(Object.keys(preflight.inputSchema.shape))
})
for (const [action, tool] of tools) {
  it(`${action} passes validated input and request context to PostgreSQL import`, async () => {
    const context = { requestId: 'mcp-180', traceId: 'trace-180' }
    await tool.handler(input, { context: { applicationLogContext: context, mcp: {} } })
    expect(f.execute).toHaveBeenCalledExactlyOnceWith(action, { ...input, sourceSha256: null }, '/fixture', { ...context, actor })
    expect(f.failure).not.toHaveBeenCalled()
  })
  it(`${action} rejects invalid requests without running the import`, async () => {
    await expect(tool.handler({ ...input, idempotencyKey: '' })).rejects.toMatchObject({ statusCode: 400 })
    expect(f.execute).not.toHaveBeenCalled()
    expect(f.log).toHaveBeenCalledWith(expect.objectContaining({ operation: `import.submission.${action}`, outcome: 'denied' }), { actor })
  })
  it(`${action} propagates import service faults and logs one submission failure`, async () => {
    const error = createError({ statusCode: 503, message: 'fixture-fault' }); f.execute.mockRejectedValueOnce(error)
    await expect(tool.handler(input)).rejects.toBe(error)
    expect(f.failure).toHaveBeenCalledExactlyOnceWith(`import.submission.${action}`, error, { actor })
  })
  it(`${action} preserves structured receipt errors and executor failures`, async () => {
    const error = new ImportReceiptError(409, 'fixture_conflict', 'fixture message'); f.execute.mockRejectedValueOnce(error)
    expect(await tool.handler(input)).toEqual({ isError: true, structuredContent: { error: { code: 'fixture_conflict', message: 'fixture message' } } })
    expect(f.failure).toHaveBeenCalledExactlyOnceWith(`import.submission.${action}`, error, { actor })
  })
}
