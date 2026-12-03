import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Workbook, Worksheet } from 'documonster/excel'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { enterprise } from '../../../db/postgresql/enterprise-tables'
import { storedFile } from '../../../db/postgresql/file-tables'
import { nativeAppAdapter } from '../../support/native-app'

const dir = mkdtempSync(join(tmpdir(), 'metric-workbook-'))
const app = nativeAppAdapter({ dir, token: 'workbook-test' })
const base = '/api/economic-indicators/'
const post = (route: string, body: object) => app.request(base + route, { method: 'POST', body: JSON.stringify(body) })
let fileId: number, enterpriseId: number, sha256: string
const book = Workbook.create()
Worksheet.addRows(Workbook.addWorksheet(book, '年度数据'), [['企业名称', '2024营业收入（万元）', '研发人数'], [], ['海潮', '1,234.00', 0]])
beforeAll(async () => {
  await app.prepare()
  const bytes = Buffer.from(await Workbook.toBuffer(book))
  mkdirSync(join(dir, 'files'))
  writeFileSync(join(dir, 'files', '年度.xlsx'), bytes)
  sha256 = createHash('sha256').update(bytes).digest('hex')
  const [file] = await app.db.insert(storedFile).values({ filename: '年度.xlsx', relPath: '年度.xlsx', ext: '.xlsx',
    bytes: BigInt(bytes.length), sha256, createdAt: new Date().toISOString() }).returning()
  fileId = file!.id
  const [owner] = await app.db.insert(enterprise).values({ name: '海潮', nameNorm: '海潮' }).returning()
  enterpriseId = owner!.id
  await app.start()
}, 60000)
afterAll(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }) })

it('previews exact cells and adopted conflicts, resolves incomplete columns and returns one receipt for concurrent retries', async () => {
  const input = { fileId, basis: '审计' }
  const first = await post('workbook', input)
  expect(first.status).toBe(200)
  expect(await first.json()).toMatchObject({ ready: false, sha256, items: [
    { enterpriseId, locator: '年度数据!B3', originalValue: '1,234.00' }, { locator: '年度数据!C3', year: null, unit: '' },
  ] })
  const scope = { enterpriseId, metric: 'revenue', year: 2024, basis: '审计' }
  const old = await (await post('values', { ...scope, material: '旧原件', locator: '原件!A1', amount: '11', unit: '万元' })).json()
  await post('adoptions', { valueId: old.id, predecessorId: null, actor: '甲', reason: '首次核实' })
  const mapped = { ...input, columns: { C: { year: 2024, unit: '人' } } }
  const preview = await (await post('workbook', mapped)).json()
  expect(preview).toMatchObject({ ready: true, items: [{ current: { material: '旧原件', amount: '11' }, conflict: true }, { current: null }] })
  const commit = () => post('workbook', { ...mapped, signature: preview.signature })
  const receipts = await Promise.all([commit(), commit()])
  expect(receipts.map(r => r.status)).toEqual([200, 200])
  const receipt = await receipts[0]!.json()
  expect(await receipts[1]!.json()).toEqual(receipt)
  expect(receipt.items).toHaveLength(2)
  const standard = await (await app.request('/api/roster/import/receipts/items?receiptId=' + receipt.receiptId)).json()
  expect(standard).toMatchObject({ total: 2, rows: receipt.items.map((i: { valueId: number }) => ({ ok: true, kind: 'indicator_value', ref: String(i.valueId) })) })
  const files = await (await app.request('/api/files?q=' + encodeURIComponent('年度.xlsx'))).json()
  expect(files.rows[0]).toMatchObject({ id: fileId, referenceCount: 1 })
  const query = new URLSearchParams({ ...scope, enterpriseId: String(enterpriseId), year: '2024' })
  const read = await (await app.request(base + 'provenance?' + query)).json()
  expect(read.values).toHaveLength(2)
  expect(read.values).toContainEqual(expect.objectContaining({ id: receipt.items[0].valueId, amount: '1234.00', originalValue: '1,234.00', locator: '年度数据!B3', material: expect.stringContaining(sha256) }))
  expect(read.history[0].valueId).toBe(old.id)
  writeFileSync(join(dir, 'files', '年度.xlsx'), 'changed')
  expect((await post('workbook', mapped)).status).toBe(409)
})

it('requires an explicit choice for duplicate names and lets a reviewer resolve unmatched source text against a verified identity', async () => {
  const [other] = await app.db.insert(enterprise).values({ name: '海潮', nameNorm: '海潮', usccNorm: '913302000000000002' }).returning()
  const source = Workbook.create()
  Worksheet.addRows(Workbook.addWorksheet(source, '核对'), [['企业名称', '2024年资产总额（万元）'], ['海潮', 11], ['旧表简称', 0]])
  const bytes = Buffer.from(await Workbook.toBuffer(source))
  writeFileSync(join(dir, 'files', '核对.xlsx'), bytes)
  const [file] = await app.db.insert(storedFile).values({ filename: '核对.xlsx', relPath: '核对.xlsx', ext: '.xlsx',
    bytes: BigInt(bytes.length), sha256: createHash('sha256').update(bytes).digest('hex'), createdAt: new Date().toISOString() }).returning()
  const input = { fileId: file!.id, basis: '核对' }
  const preview = await (await post('workbook', input)).json()
  expect(preview).toMatchObject({ ready: false, items: [{ enterpriseId: null }, { enterpriseId: null, name: '旧表简称' }] })
  const mapped = await (await post('workbook', { ...input, identities: { 2: enterpriseId, 3: other!.id }, reviewedNames: { 3: '海潮' } })).json()
  expect(mapped).toMatchObject({ ready: true, items: [
    { enterpriseId, locator: '核对!B2' }, { enterpriseId: other!.id, name: '旧表简称', locator: '核对!B3' },
  ] })
})

it('filters registered XLSX filenames before counting and paging even when other files have matching display names', async () => {
  for (const filename of ['01.pdf', '02.XLSX', '03.xlsx']) {
    await app.db.insert(storedFile).values({ filename, relPath: filename, displayName: '分页核对', ext: filename.split('.')[1]!,
      bytes: 0n, sha256: 'a'.repeat(64), createdAt: new Date().toISOString() })
  }
  const read = async (page: number) => (await app.request('/api/files?indicatorWorkbook=xlsx&q=' + encodeURIComponent('分页核对') + '&pageSize=1&page=' + page)).json()
  expect(await read(1)).toMatchObject({ total: 2, rows: [{ filename: '02.XLSX' }] })
  expect(await read(2)).toMatchObject({ total: 2, rows: [{ filename: '03.xlsx' }] })
})
