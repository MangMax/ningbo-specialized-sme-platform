import { createHash } from 'node:crypto'
import { minimalPdf } from '../../support/minimal-pdf'
import { registerEnterpriseSource } from '../../../layers/core/server/utils/enterprise-directory-postgres-write'
import { issueFixtureApiKey, registerFixtureAdmin, signInFixtureAdmin } from '../../support/admin-auth'
import { listAllMcpTools } from '../../support/mcp-tools'
import { ok } from 'node:assert/strict'
import { readDevelopmentDiscovery } from '../../roster/current-export/fixtures/specialized-export'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readlinkSync, lstatSync, linkSync, renameSync, rmSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { enterprise } from '../../../db/postgresql/enterprise-tables'
import { record, recordEvent, recordEvidence } from '../../../db/postgresql/ledger-tables'
import { eq } from 'drizzle-orm'
import { storedFile } from '../../../db/postgresql/file-tables'
import { spawnCompiledApp, reserveLoopbackPort, waitForHttp, stopOwnedChild } from '../../support/owned-process.mjs'

const dir = mkdtempSync(join(tmpdir(), 'file-physical-312-'))
const root = join(dir, 'files')
let runtime: Awaited<ReturnType<typeof postgresRuntimeFixture>>
let pool: pg.Pool
let db: ReturnType<typeof drizzle<Record<string, never>>>
const readHeaders = { authorization: 'Bearer synthetic-api-token' }
let service: { baseUrl: string; stop(): Promise<void>; crash(): Promise<void> }
let serverOutput = ''
let seq = 0
let session: Awaited<ReturnType<typeof signInFixtureAdmin>>
let mcpReadonlyKey: { id: string; key: string }
let mcpIngestionKey: { id: string; key: string }
async function rest(path: string, method = 'GET', body?: unknown, token?: string | false) {
  const headers: Record<string, string> = token === undefined
    ? session.headers
    : { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }
  const res = await fetch(`${service.baseUrl}/api/files/${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const raw = await res.text()
  return { status: res.status, body: (() => { try { return JSON.parse(raw) } catch { return raw } })() as any }
}
async function rpc(name: string, args: unknown, token?: string | false, method = 'tools/call') {
  const headers: Record<string, string> = token === undefined
    ? { ...session.headers, accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }
    : { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', ...(token ? { authorization: `Bearer ${token}` } : {}) }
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
async function modernRest(path: string, method: string, body: Record<string, unknown> = {}, token: string | false = 'synthetic-api-token') {
  const id = Number(path.split('/')[0])
  return rest(path, method, { ...await modernControls(id), ...body }, token)
}
async function writeRpc(name: string, args: Record<string, unknown>, token: string | false = 'synthetic-mcp-token') {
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
async function upload(filename: string, content: Buffer) {
  const headers = { ...session.headers, 'Tus-Resumable': '1.0.0' }
  const metadata = { filename, source: 'jxj', kind: 'announcement', year: '2024', batch: '1' }
  const create = await fetch(service.baseUrl + '/api/uploads', { method: 'POST', headers: {
    ...headers, 'Upload-Length': String(content.length),
    'Upload-Metadata': Object.entries(metadata).map(([k, v]) => k + ' ' + Buffer.from(v).toString('base64')).join(','),
  } })
  expect(create.status).toBe(201)
  const patch = await fetch(new URL(create.headers.get('location')!, service.baseUrl), { method: 'PATCH', headers: {
    ...headers, 'Upload-Offset': '0', 'content-type': 'application/offset+octet-stream',
  }, body: new Uint8Array(content) })
  expect(patch.status).toBe(204)
  return decodeURIComponent(patch.headers.get('x-upload-path')!)
}

async function startService() {
  const cwd = resolve(import.meta.dirname, '../../..')
  const port = await reserveLoopbackPort()
  const child = spawnCompiledApp(port, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...runtime.env, NUXT_BUILD_DIR: join(dir, 'nuxt-build'), NUXT_API_TOKEN: 'synthetic-api-token', NUXT_MCP_TOKEN: 'synthetic-mcp-token', NUXT_FILES_DIR: root, NUXT_INCOMING_DIR: join(dir, 'incoming') } })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { serverOutput = (serverOutput + data).slice(-12000) })
  service = { baseUrl: `http://127.0.0.1:${port}`, stop: () => stopOwnedChild(child), crash: async () => { const exited = new Promise<void>(resolveExit => child.once('exit', () => resolveExit())); process.kill(-child.pid!, 'SIGKILL'); await exited; await stopOwnedChild(child) } }
  try {
    await waitForHttp(`${service.baseUrl}/api/health`, { timeoutMs: 60000, child })
    session = await signInFixtureAdmin(service.baseUrl)
    if (!mcpReadonlyKey) mcpReadonlyKey = await issueFixtureApiKey(service.baseUrl, 'mcp_readonly', 'physical-mcp-ro', session)
    if (!mcpIngestionKey) mcpIngestionKey = await issueFixtureApiKey(service.baseUrl, 'mcp_ingestion', 'physical-mcp-ing', session)
  } catch (error) { await service.stop(); throw new Error(`${String(error)}\n${serverOutput}`) }
}
let discovery: any
beforeAll(async () => {
  discovery = await readDevelopmentDiscovery()
  runtime = await postgresRuntimeFixture({ dir })
  pool = new pg.Pool({ connectionString: runtime.url, options: '-c search_path=business,public' })
  await registerFixtureAdmin(pool, 'synthetic-api-token')
  db = drizzle<Record<string, never>>(pool)
  await startService()
}, 120_000)
afterAll(async () => {
  if (service) await service.stop()
  await pool?.end()
  runtime?.close()
  rmSync(dir, { recursive: true, force: true })
})

async function injectMaintenanceFailure(fileId: number) {
  await pool.query(`
    CREATE FUNCTION business.fail_file_maintenance() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'injected file maintenance audit failure';
    END;
    $$;
    CREATE TRIGGER fail_file_maintenance BEFORE INSERT ON business.file_maintenance_audit
      FOR EACH ROW WHEN (NEW.file_id = ${fileId})
      EXECUTE FUNCTION business.fail_file_maintenance();
  `)
  return async () => {
    await pool.query(`
      DROP TRIGGER fail_file_maintenance ON business.file_maintenance_audit;
      DROP FUNCTION business.fail_file_maintenance();
    `)
  }
}

describe("recoverable physical command", () => {
  it('reserves quarantined paths while concurrent same-name uploads land, register and replay', async () => {
    const pdfs = [1, 2, 3].map(pages => minimalPdf({ pages }))
    const send = (content: Buffer) => upload('notice.pdf', content)
    const register = (relPath: string) => rest('register', 'POST', { relPath, source: 'jxj', kind: 'announcement', year: 2024, batch: 1 })
    const path = await send(pdfs[0]!)
    expect(path).toBe('jxj/announcement/2024/1/notice.pdf')
    const first = await register(path)
    expect(first.status).toBe(201)
    const id = first.body.id
    const controls = await modernControls(id)
    const remove = () => rest(id + '?deleteDisk=1', 'DELETE', controls)
    const deleted = await remove()
    expect(deleted.status).toBe(200)
    const paths = await Promise.all(pdfs.slice(1).map(send))
    expect.soft([...paths].sort()).toEqual(['jxj/announcement/2024/1/notice (1).pdf', 'jxj/announcement/2024/1/notice (2).pdf'])
    const next = await Promise.all(paths.map(register))
    expect.soft(next.map(r => r.status)).toEqual([201, 201])
    const recover = { ...await modernControls(id), intentId: deleted.body.intent.id }
    const restore = () => rest(id + '/physical-recovery', 'POST', recover)
    const restored = await restore()
    expect(restored.status).toBe(200)
    expect(await restore()).toEqual(restored)
    expect(await remove()).toEqual(deleted)
    expect((await rest(id + '/physical-recovery')).body).toMatchObject({ deleteReceipt: deleted.body, recoverReceipt: restored.body })
    const files = [first, ...next].map(r => r.body)
    expect(new Set(files.map(f => f.id)).size).toBe(3)
    for (const [i, content] of pdfs.entries()) {
      const file = files[i]
      const sha256 = createHash('sha256').update(content).digest('hex')
      expect(file).toMatchObject({ relPath: [path, ...paths][i], sha256, bytes: content.length })
      expect(readFileSync(join(root, file.relPath))).toEqual(content)
      expect(await register(file.relPath)).toMatchObject({ status: 200, body: { id: file.id, sha256 } })
    }
  })
  it('skips a registered path with missing bytes and a disk-only collision on the next suffix', async () => {
    const f = await file()
    rmSync(join(root, f.relPath))
    const occupied = join(root, f.relPath.replace('.txt', ' (1).txt'))
    writeFileSync(occupied, 'unregistered')
    expect(await upload(f.filename, Buffer.from('new'))).toBe(f.relPath.replace('.txt', ' (2).txt'))
    expect(existsSync(join(root, f.relPath))).toBe(false)
    expect(readFileSync(occupied, 'utf8')).toBe('unregistered')
  })
  it('resumes recovery interrupted after linking the verified original and before unlinking quarantine', async () => {
    const f = await file()
    const deleted = await rest(f.id + '?deleteDisk=1', 'DELETE', await modernControls(f.id))
    const quarantine = join(root, '.physical-quarantine', deleted.body.intent.id)
    const original = join(root, f.relPath)
    linkSync(quarantine, original)
    const recovery = { ...await modernControls(f.id), intentId: deleted.body.intent.id }
    expect((await rest(f.id + '/physical-recovery', 'POST', recovery)).status).toBe(200)
    expect(existsSync(quarantine)).toBe(false)
    expect(readFileSync(original, 'utf8')).toBe('original synthetic file bytes')
  })
  it('protects an enterprise source once across several linked enterprises without current evidence', async () => {
    const f = await file()
    const owners = await db.insert(enterprise).values(['甲', '乙'].map(name => ({ name, nameNorm: name }))).returning()
    const source = { module: 'sme-roster', businessTable: 'source_document', versionKey: '1:' + f.sha256,
      channel: 'jxj', listType: 'announcement', series: '公告', acquiredOn: null, fileId: f.id, sha256: f.sha256 }
    await db.transaction(tx => registerEnterpriseSource(tx, source, owners.map(row => row.id)))
    expect.soft((await rest(f.id + '/maintenance')).body.file.referenceCount).toBe(1)
    expect((await rest(f.id + '?deleteDisk=1', 'DELETE', await modernControls(f.id))).status).toBe(409)
    expect((await rest(f.id + '/physical-recovery')).status).toBe(404)
    expect(readFileSync(join(root, f.relPath), 'utf8')).toBe('original synthetic file bytes')
  })
  it('rejects a new enterprise source if quarantine wins the file lock', async () => {
    const f = await file()
    const deleted = await rest(f.id + '?deleteDisk=1', 'DELETE', await modernControls(f.id))
    expect(deleted.status).toBe(200)
    const source = { module: 'sme-roster', businessTable: 'source_document', versionKey: '2:' + f.sha256,
      channel: 'jxj', listType: 'announcement', series: '公告', acquiredOn: null, fileId: f.id, sha256: f.sha256 }
    await expect(db.transaction(tx => registerEnterpriseSource(tx, source, []))).rejects.toMatchObject({ statusCode: 409 })
    expect((await rest(f.id + '/maintenance')).body.file.referenceCount).toBe(0)
  })
  it('quarantines original bytes and replays across transports then recovers the same identity', async () => {
    const f = await file()
    const controls = await modernControls(f.id)
    const deleted = await rest(`${f.id}?deleteDisk=1`, 'DELETE', controls)
    expect(deleted.status).toBe(200)
    expect(deleted.body).toMatchObject({ removed: true, diskDeleted: false, diskQuarantined: true, intent: { state: 'quarantined', fileId: f.id } })
    expect(existsSync(join(root, f.relPath))).toBe(false)
    const replay = await rpc('quarantine_file', { fileId: f.id, ...controls })
    expect(replay.value).toEqual(deleted.body)
    const recovery = await modernControls(f.id)
    const restored = await rpc('recover_file', { fileId: f.id, intentId: deleted.body.intent.id, ...recovery })
    expect(restored.value).toMatchObject({ removed: false, intent: { state: 'recovered' } })
    expect(readFileSync(join(root, f.relPath), 'utf8')).toBe('original synthetic file bytes')
    expect((await rest(`${f.id}/maintenance`)).body).toMatchObject({ file: { id: f.id, relPath: f.relPath, sha256: f.sha256, bytes: f.bytes }, total: 2 })
    expect((await rest(`${f.id}/physical-recovery`, 'POST', { intentId: deleted.body.intent.id, ...recovery })).body).toEqual(restored.value)
    expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', controls)).body).toEqual(deleted.body)
    expect(existsSync(join(root, f.relPath))).toBe(true)
    expect(await (await fetch(`${service.baseUrl}/api/files/${f.relPath}`, { headers: readHeaders })).text()).toBe('original synthetic file bytes')
    expect((await rpc('get_file_physical_intent', { fileId: f.id })).value).toEqual((await rest(`${f.id}/physical-recovery`)).body)
  })
  it('retains original bytes after quarantine rename and DB failure and explicitly recovers pending intent', async () => {
    const f = await file(), controls = await modernControls(f.id)
    const before = (await rest(`${f.id}/maintenance`)).body
    const clearFailure = await injectMaintenanceFailure(f.id)
    try {
      expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', controls)).status).toBe(500)
      expect(existsSync(join(root, f.relPath))).toBe(false)
      expect((await rest(`${f.id}/maintenance`)).body).toEqual(before)
      const pending = (await rest(`${f.id}/physical-recovery`)).body
      expect(pending.intent).toMatchObject({ state: 'pending', fileId: f.id })
      expect(readFileSync(join(root, '.physical-quarantine', pending.intent.id), 'utf8')).toBe('original synthetic file bytes')
    } finally { await clearFailure() }
    const pending = (await rest(`${f.id}/physical-recovery`)).body
    expect(await upload(f.filename, Buffer.from('other'))).toBe(f.relPath.replace('.txt', ' (1).txt'))
    const recovered = await rest(`${f.id}/physical-recovery`, 'POST', { intentId: pending.intent.id, ...await modernControls(f.id) })
    expect(recovered.status).toBe(200)
    expect(recovered.body.intent.state).toBe('recovered')
    expect(readFileSync(join(root, f.relPath), 'utf8')).toBe('original synthetic file bytes')
    expect((await rest(`${f.id}/maintenance`)).body).toMatchObject({ revision: 1, file: { id: f.id, removedAt: null, relPath: f.relPath } })
  })
  it('resumes the same delete key after rename failure and replays the durable receipt after process exit', async () => {
    const f = await file(), controls = await modernControls(f.id)
    const clearFailure = await injectMaintenanceFailure(f.id)
    try { expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', controls)).status).toBe(500) }
    finally { await clearFailure() }
    const completed = await rest(`${f.id}?deleteDisk=1`, 'DELETE', controls)
    expect(completed.status).toBe(200)
    await service.crash()
    await startService()
    expect((await rpc('quarantine_file', { fileId: f.id, ...controls })).value).toEqual(completed.body)
    expect((await rest(`${f.id}/maintenance`)).body).toMatchObject({ revision: 1, total: 1 })
    expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', { ...controls, basis: 'different request' })).status).toBe(409)
    const recovery = { ...await modernControls(f.id), intentId: completed.body.intent.id }
    const clearRecoveryFailure = await injectMaintenanceFailure(f.id)
    try { expect((await rest(`${f.id}/physical-recovery`, 'POST', recovery)).status).toBe(500) }
    finally { await clearRecoveryFailure() }
    expect(readFileSync(join(root, f.relPath), 'utf8')).toBe('original synthetic file bytes')
    expect((await rest(`${f.id}/physical-recovery`)).body.intent.state).toBe('recovering')
    expect((await rest(`${f.id}/maintenance`)).body.file.removedAt).not.toBeNull()
    expect((await rest(`${f.id}/physical-recovery`, 'POST', recovery)).status).toBe(200)
    expect((await rest(`${f.id}/maintenance`)).body).toMatchObject({ revision: 2, total: 2, file: { removedAt: null } })
  }, 90000)
  it.each(['same-size', 'size', 'occupied', 'dangling-symlink', 'missing'] as const)(
    'rejects a %s obstruction during explicit recovery',
    async kind => {
      const f = await file()
      const deleted = await rest(`${f.id}?deleteDisk=1`, 'DELETE', await modernControls(f.id))
      expect(deleted.status).toBe(200)
      const quarantined = join(root, '.physical-quarantine', deleted.body.intent.id)
      if (kind === 'occupied') writeFileSync(join(root, f.relPath), 'do not overwrite me')
      else if (kind === 'dangling-symlink') symlinkSync(join(root, 'absent-recovery-target'), join(root, f.relPath))
      else if (kind === 'missing') rmSync(quarantined)
      else writeFileSync(quarantined, kind === 'size' ? 'short' : 'X'.repeat(f.bytes))
      const before = (await rest(`${f.id}/maintenance`)).body
      const controls = { ...await modernControls(f.id), intentId: deleted.body.intent.id }
      expect((await rest(`${f.id}/physical-recovery`, 'POST', controls)).status).toBe(409)
      expect((await rest(`${f.id}/maintenance`)).body).toEqual(before)
      expect(existsSync(quarantined)).toBe(kind !== 'missing')
      if (kind === 'occupied' || kind === 'dangling-symlink') expect(readFileSync(quarantined, 'utf8')).toBe('original synthetic file bytes')
      if (kind === 'occupied') { expect(readFileSync(join(root, f.relPath), 'utf8')).toBe('do not overwrite me'); rmSync(join(root, f.relPath)) }
      if (kind === 'dangling-symlink') {
        expect(lstatSync(join(root, f.relPath)).isSymbolicLink()).toBe(true)
        expect(readlinkSync(join(root, f.relPath))).toBe(join(root, 'absent-recovery-target'))
        rmSync(join(root, f.relPath))
      }
      if (kind === 'same-size' || kind === 'size' || kind === 'missing') writeFileSync(quarantined, 'original synthetic file bytes')
      expect((await rest(`${f.id}/physical-recovery`, 'POST', controls)).status).toBe(200)
    },
  )
  it('same-key quarantine retries preserve dangling destination and original entries without changing bytes or audit', async () => {
    for (const obstruction of ['quarantine', 'original'] as const) {
      const f = await file(), controls = await modernControls(f.id)
      const before = (await rest(`${f.id}/maintenance`)).body
      const clearFailure = await injectMaintenanceFailure(f.id)
      try { expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', controls)).status).toBe(500) }
      finally { await clearFailure() }
      const pending = (await rest(`${f.id}/physical-recovery`)).body
      const original = join(root, f.relPath), quarantine = join(root, '.physical-quarantine', pending.intent.id)
      const destination = obstruction === 'quarantine' ? quarantine : original
      const bytesPath = obstruction === 'quarantine' ? original : quarantine
      if (obstruction === 'quarantine') renameSync(quarantine, original)
      const absentTarget = join(root, `absent-${f.id}`)
      symlinkSync(absentTarget, destination)
      expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', controls)).status).toBe(409)
      expect(lstatSync(destination).isSymbolicLink()).toBe(true)
      expect(readlinkSync(destination)).toBe(absentTarget)
      expect(existsSync(absentTarget)).toBe(false)
      expect(readFileSync(bytesPath, 'utf8')).toBe('original synthetic file bytes')
      expect((await rest(`${f.id}/maintenance`)).body).toEqual(before)
      rmSync(destination)
      expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', controls)).status).toBe(200)
      expect(readFileSync(quarantine, 'utf8')).toBe('original synthetic file bytes')
    }
  })
  it('soft removes and restores formally referenced files without changing evidence or bytes', async () => {
    const f = await file()
    const [enterpriseRow] = await db.insert(enterprise).values({ name: `引用企业${f.id}`, nameNorm: `引用企业${f.id}` }).returning()
    ok(enterpriseRow, 'Enterprise fixture insert did not return a row')
    const [recordRow] = await db.insert(record).values({ enterpriseId: enterpriseRow.id, titleCode: 'specialized_sme', source: 'jxj' }).returning()
    ok(recordRow, 'Record fixture insert did not return a row')
    const [eventRow] = await db.insert(recordEvent).values({ recordId: recordRow.id, eventType: 'award', year: 2024 }).returning()
    ok(eventRow, 'Record event fixture insert did not return a row')
    await db.insert(recordEvidence).values({ recordEventId: eventRow.id, sourceFile: f.relPath, attachment: '附件1', listNo: 1, page: 1 })
    const sourceBefore = await (await fetch(`${service.baseUrl}/api/enterprises/${enterpriseRow.id}`, { headers: readHeaders })).json()
    expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', await modernControls(f.id))).status).toBe(409)
    expect((await rest(`${f.id}/physical-recovery`)).status).toBe(404)
    expect((await rest(`${f.id}`, 'DELETE')).body).toEqual({ removed: true, diskDeleted: false, referenceCount: 1 })
    expect((await modernRest(`${f.id}/restore`, 'POST')).status).toBe(200)
    expect(await (await fetch(`${service.baseUrl}/api/enterprises/${enterpriseRow.id}`, { headers: readHeaders })).json()).toEqual(sourceBefore)
    expect(await (await fetch(`${service.baseUrl}/api/files/${f.relPath}`, { headers: readHeaders })).text()).toBe('original synthetic file bytes')
  })
  it.each(['relpath', 'symlink', 'parent-symlink'] as const)(
    'rejects physical quarantine when %s escapes the file root',
    async kind => {
      const outside = join(dir, 'outside.txt')
      writeFileSync(outside, 'outside untouched')
      const target = await file()
      if (kind === 'relpath') await db.update(storedFile).set({ relPath: '../outside.txt' }).where(eq(storedFile.id, target.id))
      else if (kind === 'symlink') { rmSync(join(root, target.relPath)); symlinkSync(outside, join(root, target.relPath)) }
      else { symlinkSync(dir, join(root, `escape-${target.id}`)); await db.update(storedFile).set({ relPath: `escape-${target.id}/outside.txt` }).where(eq(storedFile.id, target.id)) }
      expect((await rest(`${target.id}?deleteDisk=1`, 'DELETE', await modernControls(target.id))).status).toBe(409)
      expect((await rest(`${target.id}/maintenance`)).body.total).toBe(0)
      expect(readFileSync(outside, 'utf8')).toBe('outside untouched')
    },
  )
  it('discovers guarded physical commands and requires independent transport tokens and complete controls', async () => {
    const f = await file()
    expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', await modernControls(f.id), false)).status).toBe(401)
    expect((await rest(`${f.id}?deleteDisk=1`, 'DELETE', {})).status).toBe(400)
    expect((await rpc('', {}, false, 'tools/list')).status).toBe(401)
    const publicTools = (await listTools(mcpReadonlyKey.key)).tools.map((t: any) => t.name)
    const privateTools = (await listTools(mcpIngestionKey.key)).tools.map((t: any) => t.name)
    for (const name of ['quarantine_file', 'recover_file']) {
      expect(publicTools).not.toContain(name)
      expect(privateTools).toContain(name)
      expect((await rpc(name, { fileId: f.id, ...await modernControls(f.id) }, false)).status).toBe(401)
      expect((await rpc(name, { fileId: f.id, ...await modernControls(f.id) }, mcpReadonlyKey.key)).status).toBe(403)
    }
    const spec = discovery
    expect(spec.paths['/api/files/{id}/physical-recovery'].post.requestBody.content['application/json'].schema.required).toEqual(['intentId', 'expectedRevision', 'idempotencyKey', 'basis'])
    expect((await rest(`${f.id}/maintenance`)).body).toMatchObject({ total: 0, file: { removedAt: null } })
  })

})
