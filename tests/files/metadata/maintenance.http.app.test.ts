import { fixtureSessionTextActor, issueFixtureApiKey, registerFixtureAdmin, signInFixtureAdmin } from '../../support/admin-auth'
import { listAllMcpTools } from '../../support/mcp-tools'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readDevelopmentDiscovery } from '../../roster/current-export/fixtures/specialized-export'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { enterprise } from '../../../db/postgresql/enterprise-tables'
import { fileMaintenanceAudit, ocrResult, storedFile } from '../../../db/postgresql/file-tables'
import { record, recordEvent, recordEvidence } from '../../../db/postgresql/ledger-tables'
import { storedFilePart } from '../../../db/postgresql/roster-file-tables'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { spawnCompiledApp, reserveLoopbackPort, waitForHttp, stopOwnedChild } from '../../support/owned-process.mjs'
import { minimalPdf } from '../../support/minimal-pdf'

const dir = mkdtempSync(join(tmpdir(), 'file-maintenance-104-'))
const root = join(dir, 'files')
const recordedAt = '2025-01-01T00:00:00Z'
let runtime: Awaited<ReturnType<typeof postgresRuntimeFixture>>
let pool: pg.Pool
let db: ReturnType<typeof drizzle>
const apiHeaders = { authorization: 'Bearer synthetic-api-token' }
let service: { baseUrl: string; stop(): Promise<void> }
let session: Awaited<ReturnType<typeof signInFixtureAdmin>>
let mcpIngestionKey: { id: string; key: string }
let mcpReadonlyKey: { id: string; key: string }
let serverOutput = ''
let seq = 0
async function rest(path: string, method = 'GET', body?: unknown, token?: string | false) {
  const headers: Record<string, string> = token === undefined
    ? session.headers
    : { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  const res = await fetch(`${service.baseUrl}/api/files/${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const raw = await res.text()
  return { status: res.status, body: (() => { try { return JSON.parse(raw) } catch { return raw } })() as any }
}
async function rpc(name: string, args: unknown, token?: string | false, method = 'tools/call', protocolVersion = '2025-06-18') {
  const headers: Record<string, string> = token === undefined
    ? { ...session.headers, accept: 'application/json, text/event-stream', 'mcp-protocol-version': protocolVersion }
    : { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': protocolVersion, ...(token ? { authorization: `Bearer ${token}` } : {}) }
  const res = await fetch(`${service.baseUrl}/mcp`, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params: method === 'tools/call' ? { name, arguments: args } : args }) })
  const raw = await res.text()
  const body = JSON.parse(raw.startsWith('event:') ? raw.split('\n').find(line => line.startsWith('data: '))!.slice(6) : raw)
  return { status: res.status, body, value: body.result?.content?.[0]?.text ? (() => { try { return JSON.parse(body.result.content[0].text) } catch { return body.result.content[0].text } })() : body.result }
}
function listTools(token: Parameters<typeof rpc>[2]) {
  return listAllMcpTools(async params => (await rpc('', params, token, 'tools/list')).body.result)
}

const fileIds = new Map<string, number>()
async function modernControls(id: number) {
  const state = await rest(`${id}/maintenance`)
  return { expectedRevision: state.body.revision ?? 0, idempotencyKey: `fixture-command-${++seq}`, actor: 'fixture-agent', basis: 'Synthetic public-seam fixture command' }
}
async function modernRest(path: string, method: string, body: Record<string, unknown> = {}, token?: string | false) {
  const id = Number(path.split('/')[0])
  return rest(path, method, { ...await modernControls(id), ...body }, token)
}
async function writeRpc(name: string, args: Record<string, unknown>, token?: string | false) {
  const id = Number(args.fileId ?? fileIds.get(String(args.relPath)))
  return rpc(name, { ...await modernControls(id), ...args }, token)
}
async function file() {
  const relPath = `jxj/announcement/2024/1/notice-${++seq}.txt`
  mkdirSync(join(root, 'jxj/announcement/2024/1'), { recursive: true })
  writeFileSync(join(root, relPath), 'original synthetic file bytes')
  const result = await rest('register', 'POST', { relPath, source: 'jxj', kind: 'announcement', year: 2024, batch: 1 })
  expect([200, 201]).toContain(result.status)
  fileIds.set(relPath, result.body.id)
  return result.body
}
let discovery: any
beforeAll(async () => {
  discovery = await readDevelopmentDiscovery()
  runtime = await postgresRuntimeFixture({ dir })
  pool = new pg.Pool({ connectionString: runtime.url })
  await registerFixtureAdmin(pool, 'synthetic-api-token')
  db = drizzle({ client: pool })
  const cwd = resolve(import.meta.dirname, '../../..')
  const port = await reserveLoopbackPort()
  const child = spawnCompiledApp(port, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NUXT_BUILD_DIR: join(dir, 'nuxt-build'), ...runtime.env, NUXT_DB_READONLY: '0', NUXT_API_TOKEN: 'synthetic-api-token', NUXT_MCP_TOKEN: 'synthetic-mcp-token', NUXT_FILES_DIR: root, NUXT_INCOMING_DIR: join(dir, 'incoming') } })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { serverOutput = (serverOutput + data).slice(-12000) })
  service = { baseUrl: `http://127.0.0.1:${port}`, stop: () => stopOwnedChild(child) }
  try {
    await waitForHttp(`${service.baseUrl}/api/health`, { timeoutMs: 60000, child })
    session = await signInFixtureAdmin(service.baseUrl)
    mcpIngestionKey = await issueFixtureApiKey(service.baseUrl, 'mcp_ingestion', 'file-maint-mcp', session)
    mcpReadonlyKey = await issueFixtureApiKey(service.baseUrl, 'mcp_readonly', 'file-maint-mcp-ro', session)
  } catch (error) { await service.stop(); throw new Error(`${String(error)}\n${serverOutput}`) }
}, 90000)
afterAll(async () => {
  try {
    if (service) await service.stop()
  } finally {
    try { await pool?.end() }
    finally {
      try { runtime?.close() }
      finally { rmSync(dir, { recursive: true, force: true }) }
    }
  }
})

describe("file maintenance public transports", () => {
  it('exposes common files through list and detail, and only scopes the list when a category filter is selected', async () => {
    const notice = await file()
    const relPath = 'shared/common-reference.txt'
    const text = 'fixture-owned reference'
    mkdirSync(join(root, 'shared'), { recursive: true })
    writeFileSync(join(root, relPath), text)
    const [stored] = await db.insert(storedFile).values({
      relPath, filename: 'common-reference.txt', ext: 'txt', bytes: BigInt(Buffer.byteLength(text)),
      sha256: createHash('sha256').update(text).digest('hex'), createdAt: recordedAt,
    }).returning({ id: storedFile.id })
    assert.ok(stored, 'Expected the reference file to be inserted')
    const { id } = stored
    const getList = async (query = '') => {
      const res = await fetch(service.baseUrl + '/api/files' + query, { headers: apiHeaders })
      expect(res.status).toBe(200)
      return await res.json()
    }

    expect(await getList('?pageSize=1')).toMatchObject({ total: 2 })
    expect(await getList('?q=common-reference')).toMatchObject({ total: 1, rows: [{ id, relPath }] })
    expect(await getList('?q=common-reference&source=unknown')).toMatchObject({ total: 1 })
    expect(await getList('?source=jxj&categoryState=set&parseState=unparsed')).toMatchObject({
      total: 1, rows: [{ id: notice.id, source: 'jxj' }],
    })
    expect(await rest(String(id))).toEqual({ status: 200, body: text })
    const detail = await rest(`${id}/maintenance`)
    expect(detail).toMatchObject({ status: 200, body: { revision: 0, file: { id, relPath } } })
    expect(detail.body.file).not.toHaveProperty('categoryState')
    expect((await rpc('get_file', { fileId: id })).value).toMatchObject({ id, relPath })
    expect(await rest(String(id), 'PATCH', { displayName: '通用参考' })).toMatchObject({
      status: 200, body: { id, relPath, displayName: '通用参考' },
    })
    expect(await rest(`${id}/maintenance`)).toMatchObject({
      status: 200, body: { revision: 1, rows: [{ after: { displayName: '通用参考' } }] },
    })

    expect(await rest(String(id), 'DELETE')).toMatchObject({ status: 200 })
    expect(await rest(String(notice.id), 'DELETE')).toMatchObject({ status: 200 })
  })

  it('publishes the same list query parameters from the enabled categories in development OpenAPI', () => {
    const list = discovery.paths['/api/files'].get
    expect(list.parameters.map((param: { name: string }) => param.name))
      .toEqual(['source', 'categoryState', 'parseState', 'leadListUsage', 'indicatorWorkbook', 'sort', 'q', 'page', 'pageSize'])
    expect(list.parameters.slice(0, 3)).toEqual([
      { name: 'source', in: 'query', schema: { type: 'string' }, description: '来源,多值:`jxj` / `miit`。' },
      { name: 'categoryState', in: 'query', schema: { type: 'string' }, description: '分类状态,多值:`set`(已定)/ `inferred`(程序推的)/ `unset`(未定)。' },
      { name: 'parseState', in: 'query', schema: { type: 'string' }, description: '解析状态,多值:`unparsed` / `parsed` / `failed`。' },
    ])
    const patch = discovery.paths['/api/files/{id}'].patch
    expect(patch.requestBody.content['application/json'].schema.oneOf[0].properties).toMatchObject({
      source: { type: 'string', enum: ['jxj', 'miit'], nullable: true },
      year: { type: 'integer', nullable: true },
    })
    const properties = patch.responses[200].content['application/json'].schema.properties
    expect(properties.parts.items.properties.origin.enum).toEqual(['derived', 'agent', 'legacy'])
  })

  it('publishes the upload registration selector and legacy optionality in development OpenAPI', () => {
    const register = discovery.paths['/api/files/register'].post
    const schema = register.requestBody.content['application/json'].schema
    expect(schema.required).toEqual(['relPath'])
    expect(schema.properties).toMatchObject({ relPath: { type: 'string' }, fileCategory: { type: 'string' } })
    expect(Object.keys(register.responses)).toEqual(['200', '201', '400', '409'])
  })

  it('keeps registration, classification, parsing, preview and soft removal on one uploaded file ID', async () => {
    const filename = 'classification-lifecycle.pdf'
    const pdf = minimalPdf({ pages: 2 })
    const meta = { filename, source: 'jxj', kind: 'announcement' }
    const metadata = Object.entries(meta).map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`).join(',')
    const uploadHeaders = { ...apiHeaders, 'Tus-Resumable': '1.0.0' }
    const created = await fetch(service.baseUrl + '/api/uploads', {
      method: 'POST',
      headers: { ...uploadHeaders, 'Upload-Length': String(pdf.length), 'Upload-Metadata': metadata },
    })
    expect(created.status).toBe(201)
    const landed = await fetch(new URL(created.headers.get('location')!, service.baseUrl), {
      method: 'PATCH',
      headers: { ...uploadHeaders, 'Upload-Offset': '0', 'Content-Type': 'application/offset+octet-stream' },
      body: Uint8Array.from(pdf),
    })
    expect(landed.status).toBe(204)
    const relPath = decodeURIComponent(landed.headers.get('x-upload-path')!)
    expect(relPath).toBe(`jxj/announcement/${filename}`)

    const registration = await rest('register', 'POST', { relPath, source: 'jxj', kind: 'announcement' })
    expect(registration.status).toBe(201)
    const { id } = registration.body
    expect(registration.body).toMatchObject({ relPath, categoryState: 'unset', year: null, parseState: 'unparsed' })
    const classified = await rest(String(id), 'PATCH', { year: 2024, batch: 1, titleCode: 'specialized_sme' })
    expect(classified).toMatchObject({ status: 200, body: { id, categoryState: 'set', year: 2024, batch: 1 } })
    const changed = await rpc('set_file_category', { fileId: id, year: 2025, batch: 2 })
    expect(changed.value.file).toMatchObject({ id, relPath, year: 2025, batch: 2, titleCode: 'specialized_sme' })

    const parse = await rest(`${id}/parse-result`, 'GET')
    const saved = await rest(`${id}/parse-result`, 'PUT', {
      expectedVersion: parse.body.version, idempotencyKey: 'uploaded-classification-parse',
      actor: { type: 'agent', id: 'fixture' }, reason: 'Synthetic announcement',
      parts: [{ titleCode: 'specialized_sme', eventKind: 'award', year: 2025, batch: 2, rowCount: 3 }],
    })
    expect(saved).toMatchObject({ status: 200, body: { state: { fileId: id, parseState: 'parsed', parts: [{ year: 2025, rowCount: 3 }] } } })
    const filtered = await fetch(service.baseUrl + `/api/files?source=jxj&categoryState=set&parseState=parsed&q=${filename}`, { headers: apiHeaders })
    expect(await filtered.json()).toMatchObject({ total: 1, rows: [{ id, year: 2025, parseState: 'parsed' }] })

    const removed = await rest(String(id), 'DELETE')
    expect(removed).toMatchObject({ status: 200, body: { removed: true, diskDeleted: false } })
    const listing = await fetch(service.baseUrl + `/api/files?q=${filename}`, { headers: apiHeaders })
    expect(await listing.json()).toEqual({ total: 0, rows: [] })
    const after = await rest(`${id}/parse-result`)
    expect(after.body).toMatchObject({ fileId: id, removedAt: expect.any(String), parseState: 'parsed' })
    const preview = await fetch(service.baseUrl + `/api/files/${id}`, { headers: apiHeaders })
    expect(preview.status).toBe(200)
    expect(Buffer.from(await preview.arrayBuffer())).toEqual(Buffer.from(pdf))
  })

  it('accepts exact baseline REST and MCP payloads and invalidates modern revisions after legacy writes', async () => {
    const f = await file()
    await pool.query(`INSERT INTO business.file_maintenance_audit
      (file_id, revision, action, request_hash, mode, before_json, after_json, created_at)
      VALUES ($1, 1, 'update', 'historical-classification', 'legacy', '{}', '{}', '2024-01-01')`, [f.id])
    expect((await rest(`${f.id}`, 'PATCH', { year: 2025 }, false)).status).toBe(401)
    expect((await rest(`${f.id}`, 'PATCH', { year: 2025 })).status).toBe(200)
    expect((await rest(`${f.id}`, 'PATCH', { displayName: 'baseline display.txt' })).status).toBe(200)
    expect((await rest(`${f.id}`, 'PATCH', {}, false)).status).toBe(401)
    expect((await rest(`${f.id}`, 'PATCH', {})).status).toBe(200)
    const before = (await rest(`${f.id}/maintenance`)).body
    expect(before.rows.map((row: { actor: string | null }) => row.actor)).toEqual([null, fixtureSessionTextActor, fixtureSessionTextActor])
    const legacy = await rpc('set_file_category', { fileId: f.id, year: 2026 }, mcpIngestionKey.key)
    expect(legacy.value.file.year).toBe(2026)
    expect(Object.keys(legacy.value)).toEqual(['file'])
    expect(Object.keys(legacy.value.file)).not.toContain('revision')
    const after = (await rest(`${f.id}/maintenance`)).body
    expect(after.revision).toBe(before.revision + 1)
    expect(after.total).toBe(before.total + 1)
    expect(after.rows.find((r: { revision: number }) => r.revision === 1)).toMatchObject({ mode: 'legacy', actor: null, basis: null })
    expect(after.rows.at(-1)).toMatchObject({ mode: 'legacy', actor: `admin:fixture-admin-u1:key:${mcpIngestionKey.id}`, basis: null })
    expect((await pool.query(`SELECT actor, mode FROM business.file_maintenance_audit
      WHERE file_id = $1 AND revision > $2`, [f.id, before.revision])).rows).toEqual([
      { actor: `admin:fixture-admin-u1:key:${mcpIngestionKey.id}`, mode: 'legacy' },
    ])
    const registered = await rest('register', 'POST', { relPath: f.relPath, source: 'jxj', kind: 'announcement', year: '2024', batch: '1' })
    expect(registered.status).toBe(200)
    expect(registered.body.id).toBe(f.id)
    expect((await rest(`${f.id}/maintenance`)).body.revision).toBe(after.revision + 1)
    const stale = await rest(`${f.id}`, 'PATCH', { year: 2027, expectedRevision: before.revision, idempotencyKey: `modern-stale-${f.id}`, actor: 'fixture-agent', basis: 'Synthetic test reviewed year' })
    expect(stale.status).toBe(409)
    const controls = await modernControls(f.id)
    const category = { fileId: f.id, year: 2028, ...controls }
    const updated = await rpc('set_file_category', category, mcpIngestionKey.key)
    expect(updated.value.file.year).toBe(2028)
    expect((await rpc('set_file_category', category, mcpIngestionKey.key)).value).toEqual(updated.value)
    const versioned = await rest(`${f.id}/maintenance`)
    expect(versioned.body.revision).toBe(controls.expectedRevision + 1)
    expect(versioned.body.rows.at(-1)).toMatchObject({
      mode: 'versioned', actor: `admin:fixture-admin-u1:key:${mcpIngestionKey.id}`, basis: controls.basis,
    })
    const removed = await rest(`${f.id}`, 'DELETE')
    expect(removed.status).toBe(200)
    expect(Object.keys(removed.body).sort()).toEqual(['diskDeleted', 'referenceCount', 'removed'])
    expect((await rest(`${f.id}/maintenance`)).body.rows.at(-1)).toMatchObject({ action: 'remove', mode: 'legacy', actor: fixtureSessionTextActor, basis: null })
  })
  it('publishes the shared maintenance controls, restore operation and bounded history in OpenAPI', async () => {
    const spec = discovery
    const patch = spec.paths['/api/files/{id}'].patch.requestBody.content['application/json'].schema
    for (const variant of patch.oneOf) expect(variant.properties).toHaveProperty('expectedRevision')
    const restore = spec.paths['/api/files/{id}/restore'].post
    expect(restore.requestBody.content['application/json'].schema.additionalProperties).toBe(false)
    expect(restore.responses).toHaveProperty('409')
    expect(spec.paths['/api/files/{id}/maintenance'].get.parameters.find((p: any) => p.name === 'pageSize').schema.maximum).toBe(100)
  })
  it('rejects partial modern envelopes without downgrading to legacy blind writes', async () => {
    const f = await file()
    for (const part of [{ expectedRevision: 0 }, { idempotencyKey: 'partial' }, { actor: 'fixture' }, { basis: 'fixture' }]) {
      expect((await rest(`${f.id}`, 'PATCH', { year: 2025, ...part })).status).toBe(400)
      expect((await rest(`${f.id}`, 'DELETE', part)).status).toBe(400)
      expect((await rest(`${f.id}/restore`, 'POST', part)).status).toBe(400)
      for (const version of ['2025-06-18', '2025-11-25']) {
        const update = await rpc('update_file', { fileId: f.id, patch: { year: 2025 }, ...part }, mcpIngestionKey.key, 'tools/call', version)
        expect(update.status).toBe(200)
        if (version === '2025-06-18') {
          expect(update.body).toMatchObject({ jsonrpc: '2.0', error: { code: -32602, message: expect.stringContaining('Invalid input:') } })
          expect(update.body).not.toHaveProperty('result')
        } else {
          expect(update.body.result).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('Invalid input:') }] })
          expect(update.body).not.toHaveProperty('error')
        }
        const category = await rpc('set_file_category', { fileId: f.id, year: 2025, ...part }, mcpIngestionKey.key, 'tools/call', version)
        expect(category.status).toBe(200)
        expect(category.body.result).toMatchObject({ isError: true })
      }
    }
    expect((await rest(`${f.id}/maintenance`)).body).toMatchObject({ revision: 0, total: 0 })
  })
  it('requires versioned quarantine, records soft removal and keeps normal restoration unavailable until explicit recovery', async () => {
    const f = await file()
    expect((await modernRest(`${f.id}?deleteDisk=1`, 'DELETE', {}, false)).status).toBe(401)
    expect(existsSync(join(root, f.relPath))).toBe(true)
    expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', {})).status).toBe(400)
    const result = await modernRest(`${f.id}?deleteDisk=1`, 'DELETE', {})
    expect(result.body).toMatchObject({ removed: true, diskDeleted: false, diskQuarantined: true, referenceCount: 0 })
    expect(existsSync(join(root, f.relPath))).toBe(false)
    expect((await rest(`${f.id}/maintenance`)).body).toMatchObject({ total: 1, revision: 1, rows: [{ action: 'remove' }] })
    expect((await modernRest(`${f.id}/restore`, 'POST', {})).status).toBe(409)
  })
  it('bounds history pages and preserves exact read size when unrelated audit and OCR data grow', async () => {
    const f = await file()
    for (let n = 0; n < 5; n++) expect((await rest(`${f.id}`, 'PATCH', { batch: n + 2 })).status).toBe(200)
    const before = await rest(`${f.id}/maintenance?pageSize=2`)
    const unrelated = await file()
    await db.transaction(async tx => {
      const noise = 'N'.repeat(2000)
      await tx.insert(fileMaintenanceAudit).values(Array.from({ length: 500 }, (_, index): typeof fileMaintenanceAudit.$inferInsert => ({
        fileId: unrelated.id,
        revision: index + 1,
        action: 'update',
        mode: 'versioned',
        requestHash: 'synthetic',
        actor: 'noise-fixture',
        basis: noise,
        before: '{}',
        after: '{}',
        createdAt: recordedAt,
      })))
      await tx.insert(ocrResult).values({
        fileId: unrelated.id, page: 1, markdown: 'unrelated raw OCR '.repeat(32768), channel: 'upload', createdAt: recordedAt,
      })
    })
    for (let n = 0; n < 10; n++) {
      const after = await rest(`${f.id}/maintenance?pageSize=2`)
      expect(after).toEqual(before)
      expect(Buffer.byteLength(JSON.stringify(after.body))).toBeLessThan(16000)
    }
    expect(before.body.rows).toHaveLength(2)
    expect((await rest(`${f.id}/maintenance?pageSize=2&page=3`)).body.rows.map((r: any) => r.revision)).toEqual([5])
    expect((await rest(`${f.id}/maintenance?pageSize=2&page=4`)).body.rows).toEqual([])
    for (const query of ['pageSize=101', 'page=0', 'page=1.5', 'pageSize=0', 'pageSize=x']) expect((await rest(`${f.id}/maintenance?${query}`)).status).toBe(400)
    const mcp = await rpc('get_file_maintenance', { fileId: f.id, pageSize: 2 })
    expect(mcp.value).toEqual(before.body)
  })
  it('rejects missing, modified, directory and symlink restore targets without changing removed state or audit', async () => {
    for (const kind of ['missing', 'modified', 'directory', 'symlink'] as const) {
      const f = await file()
      expect((await writeRpc('remove_file', { fileId: f.id })).value.removed).toBe(true)
      const before = (await rest(`${f.id}/maintenance`)).body
      const abs = join(root, f.relPath)
      if (kind === 'modified') writeFileSync(abs, 'different synthetic bytes!!!')
      else {
        rmSync(abs)
        if (kind === 'directory') mkdirSync(abs)
        if (kind === 'symlink') { const target = join(dir, `external-${f.id}.txt`); writeFileSync(target, 'original synthetic file bytes'); symlinkSync(target, abs) }
      }
      expect((await modernRest(`${f.id}/restore`, 'POST', { expectedRevision: 1 })).status).toBe(409)
      const mcp = await writeRpc('restore_file', { fileId: f.id, expectedRevision: 1 })
      expect(mcp.body.result.isError).toBe(true)
      expect((await rest(`${f.id}/maintenance`)).body).toEqual(before)
    }
  })
  it('rejects protected fields and invalid targets and rolls back display audit if maintenance audit fails', async () => {
    const f = await file()
    const before = (await rest(`${f.id}/maintenance`)).body
    for (const patch of [{ relPath: 'other' }, { sha256: 'x' }, { parseState: 'parsed' }, { bytes: 1 }, { displayName: 'x', year: 2025 }, { displayName: '' }, { year: ['2025'] }, { batch: true }]) {
      expect((await rest(`${f.id}`, 'PATCH', patch)).status).toBe(400)
      expect((await writeRpc('update_file', { fileId: f.id, patch })).body.result.isError).toBe(true)
    }
    expect((await rest('99999999', 'PATCH', { year: 2025 })).status).toBe(404)
    expect((await rest('not-an-id/restore', 'POST', {})).status).toBe(400)
    expect((await modernRest(`${f.id}/restore`, 'POST', { deleteDisk: true })).status).toBe(400)
    expect((await writeRpc('update_file', { fileId: f.id, relPath: f.relPath, patch: { year: 2025 } })).body.result.isError).toBe(true)
    await db.execute(sql`
      CREATE FUNCTION business.reject_test_file_maintenance() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic maintenance audit failure'; END; $$;
      CREATE TRIGGER reject_test_file_maintenance BEFORE INSERT ON business.file_maintenance_audit
      FOR EACH ROW EXECUTE FUNCTION business.reject_test_file_maintenance();
    `)
    try {
      expect((await rest(`${f.id}`, 'PATCH', { displayName: 'must roll back' })).status).toBe(500)
      expect((await rest(`${f.id}/maintenance`)).body).toEqual(before)
    } finally {
      await db.execute(sql`
        DROP TRIGGER reject_test_file_maintenance ON business.file_maintenance_audit;
        DROP FUNCTION business.reject_test_file_maintenance();
      `)
    }
    expect((await rest(`${f.id}`, 'PATCH', { displayName: 'committed name' })).status).toBe(200)
    expect((await rest(`${f.id}/maintenance`)).body).toMatchObject({ revision: 1, total: 1, file: { displayName: 'committed name' } })
  })
  it('protects referenced disk bytes and preserves formal evidence, OCR and file parts across the lifecycle', async () => {
    const f = await file()
    const name = `引用企业${f.id}`
    const [owner] = await db.insert(enterprise).values({ name, nameNorm: name }).returning()
    const [ledger] = await db.insert(record).values({
      enterpriseId: owner!.id, titleCode: 'specialized_sme', source: 'jxj',
    }).returning()
    const [event] = await db.insert(recordEvent).values({
      recordId: ledger!.id, eventType: 'award', year: 2024,
    }).returning()
    await db.insert(recordEvidence).values({
      recordEventId: event!.id, sourceFile: f.relPath, attachment: '附件1', listNo: 1, page: 1,
    })
    await db.insert(ocrResult).values({
      fileId: f.id, page: 1, markdown: 'preserved original OCR', channel: 'upload', createdAt: recordedAt,
    })
    await db.insert(storedFilePart).values({
      fileId: f.id, titleCode: 'specialized_sme', eventKind: 'award', year: 2024, batch: 1,
      attachment: '附件1', rowCount: 1, origin: 'agent',
    })
    const publicJson = async (path: string) => (await fetch(`${service.baseUrl}${path}`, { headers: apiHeaders })).json()
    const detailBefore = await publicJson(`/api/enterprises/${owner!.id}`)
    const ocrBefore = await publicJson(`/api/ocr-results?fileId=${f.id}&markdown=1`)
    const before = (await rest(`${f.id}/maintenance`)).body.file
    expect((await modernRest(`${f.id}?deleteDisk=1`, 'DELETE')).status).toBe(409)
    expect(existsSync(join(root, f.relPath))).toBe(true)
    expect((await writeRpc('update_file', { fileId: f.id, patch: { displayName: '校正显示名称.txt' } })).value.file.referenceCount).toBe(1)
    expect((await writeRpc('remove_file', { fileId: f.id, deleteDisk: true })).value.diskDeleted).toBe(false)
    expect((await modernRest(`${f.id}/restore`, 'POST', {})).status).toBe(200)
    const after = (await rest(`${f.id}/maintenance`)).body.file
    expect(after).toMatchObject({ id: before.id, relPath: before.relPath, filename: before.filename, bytes: before.bytes, sha256: before.sha256, referenceCount: 1, parts: before.parts })
    expect(await publicJson(`/api/enterprises/${owner!.id}`)).toEqual(detailBefore)
    expect(await publicJson(`/api/ocr-results?fileId=${f.id}&markdown=1`)).toEqual(ocrBefore)
    const preview = await fetch(`${service.baseUrl}/api/files/${f.relPath}`, { headers: apiHeaders })
    expect(await preview.text()).toBe('original synthetic file bytes')
  })
  it('rejects unauthenticated external writes and limits MCP write discovery to authorized principals', async () => {
    const f = await file()
    for (const [method, path, body] of [['PATCH', `${f.id}`, { year: 2026 }], ['DELETE', `${f.id}`, {}], ['POST', `${f.id}/restore`, {}]] as const) {
      expect((await modernRest(path, method, body, false)).status).toBe(401)
      expect((await modernRest(path, method, body, mcpIngestionKey.key)).status).toBe(403)
    }
    for (const name of ['update_file', 'remove_file', 'restore_file']) {
      expect((await rpc(name, { fileId: f.id, patch: { year: 2026 } }, false)).status).toBe(401)
      expect((await rpc(name, { fileId: f.id }, 'synthetic-api-token')).status).toBe(403)
    }
    expect((await rpc('', {}, false, 'tools/list')).status).toBe(401)
    const publicTools = (await listTools(mcpReadonlyKey.key)).tools.map((tool: any) => tool.name)
    const privateTools = (await listTools(mcpIngestionKey.key)).tools.map((tool: any) => tool.name)
    for (const name of ['update_file', 'remove_file', 'restore_file']) { expect(publicTools).not.toContain(name); expect(privateTools).toContain(name) }
    const before = await rest(`${f.id}/maintenance`)
    expect(before.body).toMatchObject({ revision: 0, total: 0, file: { year: 2024, removedAt: null } })
  })
  it('keeps remove and restore retries stable and reads their complete audit through either transport', async () => {
    const f = await file()
    const removed = await modernRest(`${f.id}`, 'DELETE', { expectedRevision: 0, idempotencyKey: `remove-${f.id}` })
    expect(removed.status).toBe(200)
    const first = await rest(`${f.id}/maintenance`)
    expect(first.body).toMatchObject({ revision: 1, total: 1, rows: [{ action: 'remove', before: { removedAt: null } }] })
    const timestamp = first.body.file.removedAt
    await rest(`${f.id}`, 'DELETE')
    expect((await rest(`${f.id}/maintenance`)).body.file.removedAt).toBe(timestamp)
    expect((await modernRest(`${f.id}`, 'PATCH', { year: 2026 })).status).toBe(409)
    const restored = await modernRest(`${f.id}/restore`, 'POST', { expectedRevision: 1, idempotencyKey: `restore-${f.id}`, actor: 'file-reviewer', basis: 'Original bytes verified' })
    expect(restored.status).toBe(200)
    const replay = await writeRpc('restore_file', { fileId: f.id, expectedRevision: 1, idempotencyKey: `restore-${f.id}`, actor: 'file-reviewer', basis: 'Original bytes verified' })
    expect(replay.value.file.removedAt).toBeNull()
    const history = await rpc('get_file_maintenance', { relPath: f.relPath, pageSize: 100 })
    expect(history.value).toEqual((await rest(`${f.id}/maintenance?pageSize=100`)).body)
    expect(history.value).toMatchObject({ revision: 2, total: 2, rows: [{ action: 'remove' }, { action: 'restore' }] })
  })
  it('serializes competing revisions and replays a cross-transport key without duplicate audit', async () => {
    const f = await file()
    expect((await rest(`${f.id}/maintenance`)).body.revision).toBe(0)
    const command = { year: 2025, expectedRevision: 0, idempotencyKey: `update-${f.id}`, actor: 'fixture-agent', basis: 'Checked original notice' }
    const first = await rest(`${f.id}`, 'PATCH', command)
    expect(first.status).toBe(200)
    const replay = await writeRpc('update_file', { fileId: f.id, patch: { year: 2025 }, ...Object.fromEntries(Object.entries(command).filter(([k]) => k !== 'year')) })
    expect(replay.value.file.year).toBe(2025)
    const conflict = await rest(`${f.id}`, 'PATCH', { ...command, year: 2026 })
    expect(conflict.status).toBe(409)
    const results = await Promise.all([2026, 2027].map(year => modernRest(`${f.id}`, 'PATCH', { year, expectedRevision: 1, actor: 'fixture-agent', basis: 'Checked year' })))
    expect(results.map(r => r.status).sort()).toEqual([200, 409])
    const readback = await rest(`${f.id}/maintenance?pageSize=1`)
    expect(readback.body).toMatchObject({ revision: 2, total: 2, page: 1, pageSize: 1 })
    expect(readback.body.rows).toHaveLength(1)
    expect(readback.body.rows[0]).toMatchObject({ action: 'update', actor: fixtureSessionTextActor, basis: 'Checked original notice', before: { year: 2024 }, after: { year: 2025 }, revision: 1 })
    const secondPage = await rest(`${f.id}/maintenance?pageSize=1&page=2`)
    expect(secondPage.body.rows[0].revision).toBe(2)
  })
  it('updates display name and metadata and removes and restores through MCP with HTTP readback', async () => {
    const f = await file()
    const renamed = await writeRpc('update_file', { fileId: f.id, patch: { displayName: '代理显示名.txt' } })
    expect(renamed.body.result?.isError).not.toBe(true)
    expect(renamed.value.file).toMatchObject({ id: f.id, displayName: '代理显示名.txt', relPath: f.relPath, sha256: f.sha256 })
    const meta = await writeRpc('update_file', { relPath: f.relPath, patch: { year: 2025, batch: null } })
    expect(meta.value.file).toMatchObject({ year: 2025, batch: null })
    const removed = await writeRpc('remove_file', { fileId: f.id })
    expect(removed.value).toMatchObject({ removed: true, diskDeleted: false })
    expect(existsSync(join(root, f.relPath))).toBe(true)
    const restored = await writeRpc('restore_file', { relPath: f.relPath })
    expect(restored.value.file).toMatchObject({ id: f.id, removedAt: null, displayName: '代理显示名.txt', year: 2025 })
    const readback = await rest(`${f.id}/maintenance`)
    expect(readback.body.file).toMatchObject(restored.value.file)
  })
  it('restores the same file identity after soft removal without changing original bytes', async () => {
    const f = await file()
    expect((await rest(`${f.id}`, 'DELETE')).status).toBe(200)
    const restored = await modernRest(`${f.id}/restore`, 'POST', {})
    expect(restored.status).toBe(200)
    expect(restored.body).toMatchObject({ id: f.id, relPath: f.relPath, filename: f.filename, sha256: f.sha256, bytes: f.bytes, removedAt: null })
    expect(readFileSync(join(root, f.relPath), 'utf8')).toBe('original synthetic file bytes')
  })
})
