import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { nativeAppAdapter } from '../../support/native-app'
import { postgresLeadFixture } from './fixtures/postgres-leads'

const fixture = postgresLeadFixture()
const { app, dir } = fixture
const endpoint = '/api/lead-lists/versions'
const sourcePath = 'research-example.csv'
const raw = '企业名称\r\n样例企业\r\n'
const input = {
  series: '年度走访', channel: 'research', listType: 'lead', acquiredOn: '2026-11-18',
}
const originalRows = [{ rowNumber: 4, name: '样例企业', uscc: '原表格式待核对', district: '鄞州区' }, { rowNumber: 7, name: '后来匹配企业' }]
beforeAll(async () => {
  await fixture.start(({ filesDir }) => writeFileSync(join(filesDir, sourcePath), raw))
}, 60_000)
afterAll(fixture.close)

async function post(path: string, body: object, status: number) {
  const response = await app.request(path, { method: 'POST', body: JSON.stringify(body) })
  const result = await response.json()
  expect(response.status, JSON.stringify(result)).toBe(status)
  return result
}

it('registers the original file and immutable rows before explicit atomic enterprise supplementation', async () => {
  const registeredFile = await post('/api/files/register', { relPath: sourcePath }, 201)
  const source = { fileId: registeredFile.id, rows: originalRows }
  const payload = { ...input, sources: [source] }
  const unauthorized = await fetch(app.url(endpoint), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
  expect(unauthorized.status).toBe(401)
  await post(endpoint, { ...payload, acquiredOn: '2026-02-30' }, 400)
  const first = await post(endpoint, payload, 201)
  expect(await post(endpoint, { ...payload, sources: [{ ...source, rows: originalRows.toReversed() }] }, 200)).toEqual({ id: first.id, created: false })
  await post(endpoint, { ...payload, sources: [{ ...source, rows: [{ rowNumber: 4, name: '不同的名单' }] }] }, 409)
  const version = (await (await app.request(`${endpoint}/${first.id}`)).json())
  expect(version.rows).toMatchObject([
    { rowNumber: 4, name: '样例企业', uscc: '原表格式待核对', district: '鄞州区', enterpriseId: null },
    { rowNumber: 7, name: '后来匹配企业', enterpriseId: null },
  ])
  expect((await (await app.request('/api/core/enterprises')).json()).rows).toEqual([])
  const fileList = await (await app.request('/api/files?leadListUsage=source')).json()
  expect(fileList.rows.map(({ id, referenceCount }: { id: number; referenceCount: number }) => ({ id, referenceCount }))).toEqual([{ id: registeredFile.id, referenceCount: 1 }])
  const maintenance = await (await app.request(`/api/files/${registeredFile.id}/maintenance`)).json()
  const quarantine = await app.request(`/api/files/${registeredFile.id}?deleteDisk=1`, {
    method: 'DELETE', body: JSON.stringify({ expectedRevision: maintenance.revision, idempotencyKey: 'protect-lead-source',
      actor: 'fixture', basis: '测试原件保护' }),
  })
  expect(quarantine.status).toBe(409)
  const original = await app.request(`${endpoint}/${first.id}/sources/${version.sources[0].id}/download`)
  expect(original.status).toBe(200)
  expect(await original.text()).toBe(raw)
  const supplement = `${endpoint}/${first.id}/supplement`
  const review = { actor: { type: 'user', id: '复核人' }, basis: '核对原件' }
  const create = { action: 'create', rowId: version.rows[0].id, fields: { name: '样例企业' } }
  await post(supplement, { ...review, decisions: [create, { action: 'attach', rowId: version.rows[1].id, enterpriseId: 999, expectedRevision: 1 }] }, 404)
  expect((await (await app.request('/api/core/enterprises')).json()).rows).toEqual([])
  const enterprise = await post('/api/core/enterprises', { name: '后来匹配企业' }, 200)
  const attach = { action: 'attach', rowId: version.rows[1].id, enterpriseId: enterprise.id, expectedRevision: enterprise.revision }
  const confirmation = { ...review, decisions: [create, attach] }
  const linked = await post(supplement, confirmation, 200)
  expect(await post(supplement, confirmation, 200)).toEqual(linked)
  expect(linked.rows[1].enterpriseId).toBe(enterprise.id)
  const directory = '/api/core/enterprises'
  const firstPage = await (await app.request(directory + '?page=1&limit=1')).json()
  const secondPage = await (await app.request(directory + '?page=2&limit=1')).json()
  expect(firstPage).toMatchObject({ page: 1, total: 2, rows: [{ id: enterprise.id }] })
  expect(secondPage).toMatchObject({ page: 2, total: 2, rows: [{ id: linked.rows[0].enterpriseId }] })
  expect(await (await app.request(directory + '?page=200&limit=1')).json()).toEqual(secondPage)
  const matched = await (await app.request(directory + '?page=2&name=' + encodeURIComponent('后来匹配'))).json()
  expect(matched).toMatchObject({ page: 1, total: 1, rows: [{ id: enterprise.id }] })
  expect(await (await app.request(directory + '?limit=1')).json()).toEqual({ rows: firstPage.rows, nextAfter: enterprise.id })
  expect((await app.request(directory + '?page=2&after=1')).status).toBe(400)
  const sources = await (await app.request(`/api/core/enterprises/${enterprise.id}/sources`)).json()
  expect(sources.rows ?? sources).toEqual(expect.arrayContaining([expect.objectContaining({
    module: 'lead-lists', series: '年度走访', acquiredOn: '2026-11-18', fileId: registeredFile.id, sha256: registeredFile.sha256,
  })]))
  const reloaded = await (await app.request(`${endpoint}/${first.id}`)).json()
  expect(reloaded.rows.map((row: { name: string; enterpriseId: number }) => [row.name, row.enterpriseId])).toEqual([
    ['样例企业', linked.rows[0].enterpriseId], ['后来匹配企业', enterprise.id],
  ])
  const roster = await (await app.request('/api/roster/enterprises')).json()
  expect(roster.rows).toEqual([])

  const browserPath = `${endpoint}/browser-create`
  const browserPayload = { ...payload, series: '网页新增名单' }
  const origin = new URL(app.url('/')).origin
  const browserHeaders = {
    'content-type': 'application/json',
    'sec-fetch-site': 'same-origin',
    'x-lead-list-browser': '1',
    origin,
  }
  async function browserPost(path: string, headers: Record<string, string>, body: unknown = browserPayload) {
    return fetch(app.url(path), { method: 'POST', headers, body: JSON.stringify(body) })
  }
  expect((await browserPost(endpoint, browserHeaders)).status).toBe(401)
  const { 'x-lead-list-browser': _marker, ...withoutMarker } = browserHeaders
  for (const headers of [
    withoutMarker,
    { ...withoutMarker, 'x-task-center-browser': '1' },
    { ...browserHeaders, origin: 'http://example.invalid', 'x-forwarded-host': 'example.invalid' },
    { ...browserHeaders, 'sec-fetch-site': 'cross-site' },
    { ...browserHeaders, 'content-type': 'text/plain' },
  ]) {
    expect((await browserPost(browserPath, headers)).status).toBe(403)
  }
  const beforeCreate = await (await app.request(endpoint)).json()
  expect(beforeCreate.versions.map((version: { id: number }) => version.id)).toEqual([first.id])
  expect((await browserPost(browserPath, browserHeaders, { ...browserPayload, sources: [] })).status).toBe(400)
  const created = await browserPost(browserPath, browserHeaders)
  expect(created.status).toBe(201)
  const browserVersion = await created.json()
  expect(await post(endpoint, browserPayload, 200)).toEqual({ id: browserVersion.id, created: false })
  const browserDetail = await (await app.request(`${endpoint}/${browserVersion.id}`)).json()
  expect(browserDetail.rows.map(({ rowNumber, enterpriseId }: { rowNumber: number; enterpriseId: number | null }) => [rowNumber, enterpriseId])).toEqual([[4, null], [7, null]])
  const browserSupplement = `${endpoint}/${browserVersion.id}/supplement`
  const corrected = {
    decisions: [
      { action: 'create', rowId: browserDetail.rows[0].id, fields: { name: '新录入企业' } },
      { action: 'attach', rowId: browserDetail.rows[1].id, enterpriseId: enterprise.id, expectedRevision: enterprise.revision,
        fields: { name: '后来匹配企业新名称' } },
    ],
  }
  expect((await browserPost(browserSupplement, withoutMarker, corrected)).status).toBe(401)
  expect((await browserPost(browserSupplement, { ...browserHeaders, 'sec-fetch-site': 'cross-site' }, corrected)).status).toBe(401)
  expect((await browserPost(browserSupplement, browserHeaders, { decisions: [] })).status).toBe(400)
  const browserSaved = await browserPost(browserSupplement, browserHeaders, corrected)
  expect(browserSaved.status).toBe(200)
  const receipt = await browserSaved.json()
  expect(await (await browserPost(browserSupplement, browserHeaders, corrected)).json()).toEqual(receipt)
  const sourceEnterprises = await (await app.request(`${directory}?sourceId=${receipt.rows[0].enterpriseSourceId}`)).json()
  expect(sourceEnterprises.rows.map(({ name }: { name: string }) => name)).toEqual(['后来匹配企业新名称', '新录入企业'])
  const preserved = await (await app.request(`${endpoint}/${browserVersion.id}`)).json()
  expect(preserved.rows).toMatchObject([
    { name: '样例企业', uscc: '原表格式待核对', enterpriseId: receipt.rows[0].enterpriseId },
    { name: '后来匹配企业', enterpriseId: enterprise.id },
  ])
})

it('uses managed dictionary options in new lead lists and preserves references when a name changes', async () => {
  const origin = new URL(app.url('/')).origin
  const headers = {
    'content-type': 'application/json',
    'sec-fetch-site': 'same-origin',
    'x-dictionary-browser': '1',
    origin,
  }
  const sources = '/api/core/dictionaries/list-sources'
  const types = '/api/core/dictionaries/list-types'
  const saveEntry = (path: string, body: object, requestHeaders = headers) =>
    fetch(app.url(path), { method: 'POST', headers: requestHeaders, body: JSON.stringify(body) })

  expect((await saveEntry(sources, { name: '行业协会' }, { ...headers, origin: 'http://example.invalid' })).status).toBe(403)
  expect((await saveEntry('/api/core/dictionaries/regions', { name: '测试' })).status).toBe(404)
  const addSource = await saveEntry(sources, { name: '行业协会' })
  expect(addSource.status).toBe(200)
  const source = await addSource.json()
  const addType = await saveEntry(types, { name: '对接清单' })
  expect(addType.status).toBe(200)
  const type = await addType.json()
  expect((await saveEntry(sources, { name: ' 行业协会 ' })).status).toBe(409)
  expect((await saveEntry(sources, { code: 'direct', previousName: '直接添加', name: '测试' })).status).toBe(403)

  const dictionaryFile = 'dictionary-example.csv'
  writeFileSync(join(dir, 'files', dictionaryFile), raw + '字典验收企业\r\n')
  const uploaded = await post('/api/files/register', { relPath: dictionaryFile }, 201)
  const version = await post(endpoint, {
    ...input, series: '字典验收', sources: [{ fileId: uploaded.id, rows: originalRows }], channel: source.code, listType: type.code,
  }, 201)

  const renamed = await saveEntry(sources, { code: source.code, previousName: source.name, name: '行业商协会' })
  expect(renamed.status).toBe(200)
  expect(await renamed.json()).toEqual({ code: source.code, name: '行业商协会' })
  expect((await saveEntry(sources, { code: source.code, previousName: source.name, name: '商会' })).status).toBe(409)
  const catalog = await (await app.request(endpoint)).json()
  expect(catalog.channels).toContainEqual({ code: source.code, name: '行业商协会' })
  expect(catalog.listTypes).toContainEqual(type)
  expect(catalog.versions.find(({ id }: { id: number }) => id === version.id)).toMatchObject({
    channel: source.code, listType: type.code,
  })
  const titles = await (await app.request('/api/roster/dictionaries/titles')).json()
  expect(titles.map(({ code }: { code: string }) => code)).toContain('little_giant')
})

it('appends verified originals atomically and preserves review, pagination and per-original provenance', async () => {
  const sources = []
  for (const [i, label] of ['鄞州', '奉化', '余姚', '镇海'].entries()) {
    const filename = label + '.csv'
    writeFileSync(join(dir, 'files', filename), label)
    const file = await post('/api/files/register', { relPath: filename }, 201)
    sources.push({ fileId: file.id as number, sourceLabel: label, acquiredOn: '2026-11-2' + i,
      rows: [{ rowNumber: 1, name: label + '企业' }] })
  }
  const [a, b, c, d] = sources as [typeof sources[number], typeof sources[number], typeof sources[number], typeof sources[number]]
  const body = { ...input, series: '同期分批核对', sources: [b, a] }
  const first = await post(endpoint, body, 201)
  expect(await post(endpoint, { ...body, sources: [a, b] }, 200)).toEqual({ id: first.id, created: false })
  const path = endpoint + '/' + first.id
  const read = async (suffix = '') => (await (await app.request(path + suffix)).json())
  const original = await read()
  expect(original).toMatchObject({ sourceCount: 2, rowCount: 2, linkedRowCount: 0,
    sources: [{ sourceLabel: '鄞州', rowCount: 1 }, { sourceLabel: '奉化', rowCount: 1 }] })
  expect(fixture.app.psql(['-Atc', "SELECT count(*) FROM business.enterprise_source WHERE series='同期分批核对'"]).trim()).toBe('0')
  const review = { actor: { type: 'agent', id: '跨原件核对' }, basis: '逐行核对' }
  const [one, two] = original.rows
  const create = (rowId: number, name: string) => ({ action: 'create', rowId, fields: { name } })
  const conflict = await post(path + '/supplement', { ...review, decisions: [create(one.id, '甲（企业）'), create(two.id, '甲 企业')] }, 409)
  expect(conflict.message).toContain('鄞州')
  expect(conflict.message).toContain('奉化')
  const codeConflict = await post(path + '/supplement', { ...review, decisions: [
    { ...create(one.id, '甲'), fields: { name: '甲', uscc: '９１３３０２０１７１３３６０２８４７' } },
    { ...create(two.id, '乙'), fields: { name: '乙', uscc: '913302017133602847' } },
  ] }, 409)
  expect(codeConflict.message).toContain('第 1 行')
  const target = await post('/api/core/enterprises', { name: '已核对跨区企业' }, 200)
  const edit = (rowId: number, name: string) => ({ action: 'attach', rowId, enterpriseId: target.id,
    expectedRevision: target.revision, fields: { name } })
  expect((await post(path + '/supplement', { ...review, decisions: [edit(one.id, '甲'), edit(two.id, '乙')] }, 409)).message).toContain('奉化')
  const confirmed = { ...review, decisions: [create(one.id, '鄞州已核对企业'), edit(two.id, '奉化已核对企业')] }
  const receipt = await post(path + '/supplement', confirmed, 200)
  expect(receipt.rows.map((r: { versionSourceId: number }) => r.versionSourceId)).toEqual(original.sources.map((s: { id: number }) => s.id))
  expect(receipt.rows[0].enterpriseSourceId).not.toBe(receipt.rows[1].enterpriseSourceId)
  const append = path + '/sources'
  await post(append, { sources: [{ fileId: c.fileId, rows: c.rows }] }, 400)
  const late = { ...d, rows: Array.from({ length: 26 }, (_, i) => ({ rowNumber: i + 1, name: i ? '企业' + i : a.rows[0]!.name })) }
  const origin = new URL(app.url('/')).origin
  const browser = { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', origin, 'x-lead-list-browser': '1' },
    body: JSON.stringify({ sources: [late] }) }
  expect((await fetch(app.url(append), { ...browser, headers: { ...browser.headers, origin: 'https://example.invalid' } })).status).toBe(401)
  const saved = await fetch(app.url(append), browser)
  expect(saved.status).toBe(200)
  const appended = await saved.json()
  const replay = await Promise.all([post(append, { sources: [late] }, 200), post(append, { sources: [late] }, 200)])
  expect(replay).toEqual([appended, appended])
  await post(append, { sources: [c, { ...late, sourceLabel: '不同' }] }, 409)
  expect(await post(path + '/supplement', confirmed, 200)).toEqual(receipt)
  const after = await read()
  expect(fixture.app.psql(['-Atc', "SELECT count(*) FROM business.enterprise_source WHERE series='同期分批核对'"]).trim()).toBe('2')
  for (const [index, row] of receipt.rows.entries()) {
    const provenance = await (await app.request(`/api/core/enterprises/${row.enterpriseId}/sources`)).json()
    expect(provenance).toContainEqual(expect.objectContaining({
      id: row.enterpriseSourceId, fileId: original.sources[index].fileId, acquiredOn: original.sources[index].acquiredOn,
      versionKey: String(row.versionSourceId),
    }))
  }
  expect(after).toMatchObject({ sourceCount: 3, rowCount: 28, linkedRowCount: 2, total: 28, page: 1, pageSize: 25 })
  expect(after.rows).toHaveLength(25)
  expect(after.sources.map((s: { rowCount: number; linkedRowCount: number }) => [s.rowCount, s.linkedRowCount])).toEqual([[1, 1], [1, 1], [26, 0]])
  expect((await read('?linked=linked')).rows).toMatchObject([{ id: one.id, enterpriseId: receipt.rows[0].enterpriseId },
    { id: two.id, enterpriseId: target.id }])
  const lateId = appended.sources[0].id
  expect(await read('?sourceId=' + lateId + '&linked=unlinked&page=2&pageSize=25')).toMatchObject({ total: 26, page: 2, rows: [{ sourceId: lateId, rowNumber: 26 }] })
  const sorted = '?sourceId=' + lateId + '&linked=unlinked&sort=linked:asc,rowNumber:desc&pageSize=25'
  expect((await read(sorted)).rows.map((row: { rowNumber: number }) => row.rowNumber)).toEqual(Array.from({ length: 25 }, (_, i) => 26 - i))
  expect(await read(sorted + '&page=2')).toMatchObject({ total: 26, page: 2, rows: [{ sourceId: lateId, rowNumber: 1 }] })
  expect(await read('/identities')).toContainEqual(['name:鄞州企业', 2])
  expect(await (await app.request(path + '/sources/' + lateId + '/download')).text()).toBe('镇海')
  expect((await app.request(endpoint + '/' + (first.id + 100) + '/sources/' + lateId + '/download')).status).toBe(404)
  expect((await app.request(path + '?linked=maybe')).status).toBe(400)
  const exported = await post('/api/lead-lists/exports', { versionId: first.id, clientRequestId: crypto.randomUUID() }, 202)
  const job = await app.terminal(exported.jobId)
  expect(job.result.rowCount).toBe(28)
  const response = await app.request(job.result.downloadUrl)
  expect(response.headers.get('content-type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()) as unknown as Parameters<ExcelJS.Xlsx['load']>[0])
  const sheet = workbook.getWorksheet('线索名单')!
  const exportedRows = Array.from({ length: sheet.rowCount }, (_, i) =>
    Array.from({ length: 6 }, (_, j) => String(sheet.getRow(i + 1).getCell(j + 1).value ?? '')),
  )
  expect(exportedRows).toContainEqual(['同期分批核对', '2026-11-20', '鄞州.csv', '鄞州', '1', '鄞州企业'])
  expect(exportedRows).toContainEqual(['同期分批核对', '2026-11-23', '镇海.csv', '镇海', '26', '企业25'])
})

it('serializes overlapping create and append retries using the period and original file identities', async () => {
  const sources = []
  for (const label of ['首批甲', '首批乙', '后到甲', '后到乙']) {
    const relPath = label + '.csv'
    writeFileSync(join(dir, 'files', relPath), label)
    const { id } = await post('/api/files/register', { relPath }, 201)
    sources.push({ fileId: Number(id), acquiredOn: '2026-11-30', rows: [{ rowNumber: 1, name: label }] })
  }
  const initial = sources.slice(0, 2)
  const version = { ...input, series: '并发接收' }
  const create = (batch: typeof initial) => app.request(endpoint, { method: 'POST', body: JSON.stringify({ ...version, sources: batch }) })
  const responses = await Promise.all([create(initial), create(initial.toReversed())])
  expect(responses.map(r => r.status).sort()).toEqual([200, 201])
  const [first, second] = await Promise.all(responses.map(r => r.json()))
  expect(second.id).toBe(first.id)
  const path = endpoint + '/' + first.id
  const next = sources.slice(2)
  const receipts = await Promise.all([post(path + '/sources', { sources: next }, 200), post(path + '/sources', { sources: next.toReversed() }, 200)])
  expect(receipts[0]).toEqual(receipts[1])
  expect(await (await app.request(path)).json()).toMatchObject({ sourceCount: 4, rowCount: 4 })
  expect(await post(endpoint, { ...version, sources: initial }, 200)).toEqual({ id: first.id, created: false })
  writeFileSync(join(dir, 'files', '后到甲.csv'), '外部更动')
  expect((await app.request(path + '/sources/' + receipts[0].sources[0].id + '/download')).status).toBe(409)
  await post(path + '/sources', { sources: next }, 409)
})

it('allows inspection but rejects both append entry points in read-only mode', async () => {
  const relPath = '只读验证.csv'
  writeFileSync(join(dir, 'files', relPath), '只读验证')
  const file = await post('/api/files/register', { relPath }, 201)
  const source = { fileId: file.id, acquiredOn: '2026-12-01', rows: [{ rowNumber: 1, name: '只读企业' }] }
  const version = await post(endpoint, { ...input, series: '只读期间', sources: [source] }, 201)
  const readOnly = nativeAppAdapter({ dir, token: 'isolated-readonly', launch: ({ cwd, port }) => ({
    args: [join(cwd, '.output/server/index.mjs')], env: { HOST: '127.0.0.1', PORT: String(port),
      NUXT_POSTGRES_DIRECTORY_URL: app.postgresUrl, NUXT_DB_READONLY: '1' },
  }) })
  try {
    await readOnly.start()
    const path = endpoint + '/' + version.id
    expect((await readOnly.request(path)).status).toBe(200)
    const payload = { method: 'POST', body: JSON.stringify({ sources: [source] }) }
    expect((await readOnly.request(path + '/sources', payload)).status).toBe(503)
    expect((await readOnly.request(path + '/sources', { ...payload, headers: {
      'content-type': 'application/json', 'sec-fetch-site': 'same-origin', origin: readOnly.url(''), 'x-lead-list-browser': '1',
    } })).status).toBe(503)
    expect(await (await readOnly.request(path)).json()).toMatchObject({ sourceCount: 1, rowCount: 1 })
  } finally { await readOnly.close() }
}, 30_000)
