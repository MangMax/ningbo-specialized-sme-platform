import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  AUTH_API_KEY_PRESETS,
  FULL_ADMIN_SESSION_PERMISSIONS,
  formatStructuredAuditActor,
  formatTextAuditActor,
  type AdminPrincipal,
} from '../../../layers/core/server/utils/auth-contract'
import {
  MCP_REGISTERED_TOOLS,
  authorizeMcpToolCall,
  computeMcpCursorFingerprint,
  decodeMcpBoundCursor,
  encodeMcpBoundCursor,
  filterVisibleMcpTools,
  prepareAuthorizedMcpJsonRpc,
} from '../../../server/mcp-access-policy'
import { closePostgresDirectoryDb, usePostgresDirectoryDb } from '../../../db/postgresql/client'
import { fileLocator, postgresPageImagesForAgent, requirePostgresFileRef } from '../../../layers/core/server/utils/file-agent-reference'
import { normalizeParseParts } from '../../../layers/sme-roster/server/utils/parse-result-model'
import { minimalPdf } from '../../support/minimal-pdf'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'

function makePrincipal(
  via: 'session' | 'api_key',
  preset?: keyof typeof AUTH_API_KEY_PRESETS,
): AdminPrincipal {
  if (via === 'session') {
    return {
      type: 'admin',
      id: 'admin-1',
      name: 'Admin One',
      email: 'admin1@local.test',
      via: 'session',
      permissions: { ...FULL_ADMIN_SESSION_PERMISSIONS },
    }
  }
  return {
    type: 'admin',
    id: 'admin-1',
    name: 'Admin One',
    email: 'admin1@local.test',
    via: 'api_key',
    keyId: `key-${preset}`,
    permissions: Object.fromEntries(
      Object.entries(AUTH_API_KEY_PRESETS[preset!].permissions).map(([k, v]) => [k, [...v]]),
    ),
  }
}

describe('MCP 统一主体授权与游标策略', () => {
  const sessionAdmin = makePrincipal('session')
  const mcpReadonly = makePrincipal('api_key', 'mcp_readonly')
  const mcpIngestion = makePrincipal('api_key', 'mcp_ingestion')
  const restReadonly = makePrincipal('api_key', 'rest_readonly')
  const opsLogsRead = makePrincipal('api_key', 'ops_logs_read')

  it('覆盖全部 78 个已注册工具，并对未知工具默认拒绝', () => {
    const coreFiles = readdirSync(join(process.cwd(), 'layers/core/server/mcp/tools'))
      .filter(f => f.endsWith('.ts'))
      .map(f => f.slice(0, -3))
    const rosterFiles = readdirSync(join(process.cwd(), 'layers/sme-roster/server/mcp/tools'))
      .filter(f => f.endsWith('.ts'))
      .map(f => f.slice(0, -3))
    const diskTools = [...coreFiles, ...rosterFiles].sort()
    expect(diskTools).toHaveLength(78)
    expect([...MCP_REGISTERED_TOOLS].sort()).toEqual(diskTools)

    // Unknown tool fails closed even for admin session
    expect(authorizeMcpToolCall(sessionAdmin, 'non_existent_tool', {})).toMatchObject({ ok: false, status: 403 })
    expect(authorizeMcpToolCall({ type: 'anonymous' }, 'list_files', {})).toMatchObject({ ok: false, status: 401 })
  })

  it('按传输面与动作集筛选可见目录，且与执行期复核一致', () => {
    const sessionVisible = filterVisibleMcpTools(MCP_REGISTERED_TOOLS, sessionAdmin)
    const ingestionVisible = filterVisibleMcpTools(MCP_REGISTERED_TOOLS, mcpIngestion)
    const readonlyVisible = filterVisibleMcpTools(MCP_REGISTERED_TOOLS, mcpReadonly)
    const logsVisible = filterVisibleMcpTools(MCP_REGISTERED_TOOLS, opsLogsRead)
    const restVisible = filterVisibleMcpTools(MCP_REGISTERED_TOOLS, restReadonly)

    expect(sessionVisible.size).toBe(78)
    expect(restVisible.size).toBe(0)
    expect([...logsVisible].sort()).toEqual(['get_runtime_log', 'get_runtime_log_policy', 'list_runtime_logs'])

    // High-sensitivity log write tools are strictly session-only
    for (const tool of ['clear_runtime_logs', 'set_runtime_log_policy']) {
      expect(sessionVisible.has(tool)).toBe(true)
      expect(ingestionVisible.has(tool)).toBe(false)
      expect(readonlyVisible.has(tool)).toBe(false)
      expect(logsVisible.has(tool)).toBe(false)
      expect(authorizeMcpToolCall(mcpIngestion, tool, {})).toMatchObject({ ok: false, status: 403 })
      expect(authorizeMcpToolCall(opsLogsRead, tool, {})).toMatchObject({ ok: false, status: 403 })
      expect(authorizeMcpToolCall(sessionAdmin, tool, {})).toMatchObject({ ok: true })
    }

    // preflight_roster_batch requires business:write per matrix §2.2
    expect(readonlyVisible.has('preflight_roster_batch')).toBe(false)
    expect(ingestionVisible.has('preflight_roster_batch')).toBe(true)
    expect(authorizeMcpToolCall(mcpReadonly, 'preflight_roster_batch', {})).toMatchObject({ ok: false, status: 403 })
    expect(authorizeMcpToolCall(mcpIngestion, 'preflight_roster_batch', {})).toMatchObject({ ok: true })

    // mcp_readonly sees all business:read + files:read + jobs:read + difference_snapshot (35 + 7 + 2 + 1 = 45)
    expect(readonlyVisible.size).toBe(45)
    // mcp_ingestion sees all non-log tools (78 - 5 = 73)
    expect(ingestionVisible.size).toBe(73)
  })

  it('参数分支工具：difference_snapshot 按 action 分判；get_roster_evidence / get_official_event 统一要求 business:read', () => {
    expect(authorizeMcpToolCall(mcpReadonly, 'difference_snapshot', { action: 'read' })).toMatchObject({ ok: true })
    expect(authorizeMcpToolCall(mcpReadonly, 'difference_snapshot', { action: 'create' })).toMatchObject({ ok: false, status: 403 })
    expect(authorizeMcpToolCall(mcpReadonly, 'difference_snapshot', { action: 'retry' })).toMatchObject({ ok: false, status: 403 })
    expect(authorizeMcpToolCall(mcpIngestion, 'difference_snapshot', { action: 'create' })).toMatchObject({ ok: true })
    expect(authorizeMcpToolCall(mcpIngestion, 'difference_snapshot', { action: 'retry' })).toMatchObject({ ok: true })
    expect(authorizeMcpToolCall(opsLogsRead, 'difference_snapshot', { action: 'read' })).toMatchObject({ ok: false, status: 403 })

    for (const tool of ['get_roster_evidence', 'get_official_event']) {
      expect(authorizeMcpToolCall(mcpReadonly, tool, { id: 1 })).toMatchObject({ ok: true })
      expect(authorizeMcpToolCall(mcpReadonly, tool, { id: 1, official: 'latest' })).toMatchObject({ ok: true })
      expect(authorizeMcpToolCall(opsLogsRead, tool, { id: 1 })).toMatchObject({ ok: false, status: 403 })
      expect(authorizeMcpToolCall(opsLogsRead, tool, { id: 1, official: 'latest' })).toMatchObject({ ok: false, status: 403 })
    }
  })

  it('JSON-RPC 批量请求逐项校验，禁止合法只读调用混夹越权写工具', () => {
    const batch = [
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_files', arguments: {} } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'difference_snapshot', arguments: { action: 'create' } } },
    ]
    const denied = prepareAuthorizedMcpJsonRpc({ body: batch, principal: mcpReadonly })
    expect(denied.ok).toBe(false)
    if (!denied.ok) expect(denied.response.status).toBe(403)

    const allowed = prepareAuthorizedMcpJsonRpc({ body: batch, principal: mcpIngestion })
    expect(allowed.ok).toBe(true)
  })

  it('分页游标绑定权限指纹：降权或裸数字游标立即拒绝', () => {
    const ingestionTools = [...filterVisibleMcpTools(MCP_REGISTERED_TOOLS, mcpIngestion)]
    const readonlyTools = [...filterVisibleMcpTools(MCP_REGISTERED_TOOLS, mcpReadonly)]
    const ingestionFp = computeMcpCursorFingerprint('tools/list', mcpIngestion, ingestionTools)
    const readonlyFp = computeMcpCursorFingerprint('tools/list', mcpReadonly, readonlyTools)
    expect(ingestionFp).not.toBe(readonlyFp)

    const cursor = encodeMcpBoundCursor(50, ingestionFp)
    expect(decodeMcpBoundCursor(cursor, ingestionFp)).toEqual({ ok: true, offset: '50' })
    expect(decodeMcpBoundCursor(cursor, readonlyFp).ok).toBe(false)
    expect(decodeMcpBoundCursor('50', ingestionFp).ok).toBe(false)
    expect(decodeMcpBoundCursor('v1.50.0000000000000000', ingestionFp).ok).toBe(false)
  })

  it('操作人编码遵循 ADR §2.1 兼容契约', () => {
    expect(formatStructuredAuditActor(sessionAdmin)).toEqual({ type: 'user', id: 'admin:admin-1' })
    expect(formatStructuredAuditActor(mcpIngestion)).toEqual({ type: 'agent', id: 'admin:admin-1:key:key-mcp_ingestion' })
    expect(formatTextAuditActor(sessionAdmin)).toBe('admin:admin-1')
    expect(formatTextAuditActor(mcpIngestion)).toBe('admin:admin-1:key:key-mcp_ingestion')
  })
})

describe('解析段输入', () => {
  it('normalizeParseParts:附件名归一 + 排序', () => {
    const r = normalizeParseParts([
      {
        titleCode: 'specialized_sme',
        eventKind: 'review',
        year: 2021,
        batch: 2,
        attachment: '附 件 2',
        rowCount: 67,
      },
      {
        titleCode: 'specialized_sme',
        eventKind: 'award',
        year: 2024,
        batch: 2,
        attachment: '附 件 1',
        rowCount: 389,
      },
    ])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // 归一:两种写法都收成「附件N」。
    expect(r.parts.map((p) => p.attachment)).toEqual(['附件1', '附件2'])
    // 排序:认定在前、复核在后(compareParts 的口径)。
    expect(r.parts.map((p) => p.eventKind)).toEqual(['award', 'review'])
    expect(r.parts.map((p) => p.rowCount)).toEqual([389, 67])
  })

  it('normalizeParseParts:同坐标给两遍报错(不自动合并)', () => {
    const part = {
      titleCode: 'specialized_sme',
      eventKind: 'award' as const,
      year: 2024,
      batch: 2,
      attachment: '附件1',
    }
    const r = normalizeParseParts([part, { ...part, attachment: '附 件 1', rowCount: 5 }])
    expect(r.ok).toBe(false)
    expect(r.ok === false && r.message).toContain('重复')
  })

  it('normalizeParseParts:称号 / 事件 / 年份 / 批次 / 行数都在白名单内', () => {
    const bad = [
      { titleCode: '不存在', eventKind: 'award' },
      { titleCode: 'specialized_sme', eventKind: '不存在' },
      { titleCode: 'specialized_sme', eventKind: 'award', year: 1234 },
      { titleCode: 'specialized_sme', eventKind: 'award', batch: 0 },
      { titleCode: 'specialized_sme', eventKind: 'award', rowCount: -1 },
    ]
    for (const p of bad) {
      const r = normalizeParseParts([p as never])
      expect(r.ok).toBe(false)
    }
    // 合法:年份/批次可空(导出表无附件、部分维护批次无年份)。
    const ok = normalizeParseParts([
      { titleCode: 'innovative_sme', eventKind: 'maintain', year: null, batch: null, attachment: null },
    ])
    expect(ok.ok).toBe(true)
  })

})

describe('MCP 文件引用与页图', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-file-surface-'))
  const pdfPath = 'jxj/announcement/2024/2/unrendered.pdf'
  const spreadsheetPath = 'miit/export/名单.xlsx'
  const removedPath = 'jxj/announcement/2023/1/已移出的文件.pdf'
  const removedAt = '2026-10-14T00:00:00.000Z'
  let runtime: Awaited<ReturnType<typeof postgresRuntimeFixture>> | undefined
  const db = () => usePostgresDirectoryDb()

  beforeAll(async () => {
    runtime = await postgresRuntimeFixture({ dir })
    vi.stubEnv('NUXT_POSTGRES_DIRECTORY_URL', runtime.url)
    vi.stubEnv('NUXT_DB_READONLY', '0')
    const pdf = minimalPdf({ pages: 3 })
    mkdirSync(join(dir, 'jxj/announcement/2024/2'), { recursive: true })
    writeFileSync(join(dir, pdfPath), pdf)
    const sha256 = createHash('sha256').update(pdf).digest('hex')
    await db().execute(sql`
      INSERT INTO business.stored_file (rel_path, filename, ext, bytes, sha256, removed_at, created_at)
      VALUES (${pdfPath}, ${basename(pdfPath)}, 'pdf', ${pdf.length}, ${sha256}, NULL, '2026-11-22'),
        (${spreadsheetPath}, ${basename(spreadsheetPath)}, 'xlsx', 1, ${'b'.repeat(64)}, NULL, '2026-11-22'),
        (${removedPath}, ${basename(removedPath)}, 'pdf', 1, ${'b'.repeat(64)}, ${removedAt}, '2026-11-22')
    `)
  }, 20_000)

  afterAll(async () => {
    try {
      await closePostgresDirectoryDb()
      runtime?.close()
    } finally {
      vi.unstubAllEnvs()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('id 与 relPath 恰给其一且 id 必须是正整数', () => {
    expect(fileLocator({ fileId: 1, relPath: pdfPath })).toMatchObject({ ok: false, message: expect.stringContaining('只能给一个') })
    expect(fileLocator({})).toMatchObject({ ok: false, message: expect.stringContaining('必须给') })
    for (const fileId of [0, -1, 1.5]) {
      expect(fileLocator({ fileId })).toMatchObject({ ok: false, message: expect.stringContaining('正整数') })
    }
  })

  it('按 id 与相对路径解析到同一个文件', async () => {
    const byPath = await requirePostgresFileRef(db(), { relPath: pdfPath })
    expect(byPath.relPath).toBe(pdfPath)
    expect(await requirePostgresFileRef(db(), { fileId: byPath.id })).toEqual(byPath)
  })

  it('不存在的 id 与相对路径返回 404 及中文原因', async () => {
    for (const ref of [{ fileId: 999999 }, { relPath: 'jxj/announcement/2024/1/没有这个.pdf' }]) {
      await expect(requirePostgresFileRef(db(), ref)).rejects.toMatchObject({
        statusCode: 404, message: expect.stringContaining('文件不存在'),
      })
    }
  })

  it('已移出文件可以读取且拒绝普通写入引用', async () => {
    const ref = { relPath: removedPath }
    await expect(requirePostgresFileRef(db(), ref)).rejects.toMatchObject({ statusCode: 404, message: expect.stringContaining('已移出库') })
    expect(await requirePostgresFileRef(db(), ref, { allowRemoved: true })).toMatchObject({ relPath: removedPath, removedAt })
  })

  it('非 PDF 返回 415，文件不存在返回 404，分辨率非法返回 400', async () => {
    await expect(postgresPageImagesForAgent(db(), dir, { relPath: spreadsheetPath }))
      .resolves.toMatchObject({ ok: false, statusCode: 415 })
    await expect(postgresPageImagesForAgent(db(), dir, { relPath: 'missing.pdf' }))
      .rejects.toMatchObject({ statusCode: 404 })
    await expect(postgresPageImagesForAgent(db(), dir, { relPath: pdfPath, dpi: 9999 }))
      .resolves.toMatchObject({ ok: false, statusCode: 400 })
  })

  it('读取未渲染 PDF 的页数并保留空页图目录', async () => {
    expect(await postgresPageImagesForAgent(db(), dir, { relPath: pdfPath })).toMatchObject({
      ok: true, value: { pageCount: 3, rendered: 0, pages: [] },
    })
    expect(readdirSync(join(dir, 'jxj/announcement/2024/2'))).toEqual([basename(pdfPath)])
  })
})
