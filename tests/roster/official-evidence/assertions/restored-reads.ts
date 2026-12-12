import ExcelJS from 'exceljs'
import { expect } from 'vitest'
import { z } from 'zod'
import type { ReceiptRestore } from '../fixtures/receipt-restore'

function query(args: Record<string, string | number>) {
  return new URLSearchParams(Object.entries(args).map(([key, value]) => [key, String(value)])).toString()
}

export async function checkRestoredDetails({ app, source, scope, decisionVersionId, nativeTool }: ReceiptRestore) {
  const { http } = source
  const ledgerDetailPath = '/api/enterprises/' + scope.enterpriseId
  const nativeLedgerDetail = await app.request(ledgerDetailPath)
  expect(nativeLedgerDetail.status).toBe(200)
  expect(await nativeLedgerDetail.json()).toEqual((await http(ledgerDetailPath)).body)
  expect((await app.request('/api/enterprises/99999999')).status).toBe(404)
  const rosterDetailPath = '/api/roster/enterprises/' + scope.enterpriseId
  const rosterResponse = await app.request(rosterDetailPath)
  const rosterNative = await rosterResponse.json()
  expect(rosterResponse.status, JSON.stringify(rosterNative)).toBe(200)
  const rosterSource = await http(rosterDetailPath)
  expect(rosterSource.status).toBe(200)
  const detailShape = z.object({
    businessTimeline: z.object({ asOf: z.string() }).passthrough(),
    qualificationAssessment: z.object({ asOf: z.string(), snapshotId: z.string() }).passthrough(),
  }).passthrough()
  const comparable = (value: unknown) => {
    const same = detailShape.parse(value)
    const { asOf: _timestamp, snapshotId: _snapshot, ...assessment } = same.qualificationAssessment
    const { asOf: _timelineTimestamp, ...timeline } = same.businessTimeline
    return { ...same,qualificationAssessment:assessment,businessTimeline:timeline }
  }
  expect(comparable(rosterNative)).toEqual(comparable(rosterSource.body))
  const entries = query(scope)
  const decisionReads = [
    ['/api/roster/decision-lifecycle/current?' + entries, 'get_current_difference_decision', scope],
    ['/api/roster/decision-lifecycle/' + decisionVersionId, 'get_difference_decision', { id: decisionVersionId }],
    ['/api/roster/decision-lifecycle/history?' + entries + '&pageSize=1&page=2', 'list_difference_decision_history', { ...scope, page: 2, pageSize: 1 }],
  ] as const
  const mcpDetail = await nativeTool('get_enterprise_detail',{enterpriseId:scope.enterpriseId})
  expect(mcpDetail.isError).toBe(false)
  expect(comparable(mcpDetail.body)).toEqual(comparable(rosterNative))
  for (const [path, name, args] of decisionReads) {
    const original = await http(path), native = await app.request(path)
    expect(original.status, JSON.stringify(original.body)).toBe(200)
    expect(native.status, await native.clone().text()).toBe(200)
    expect(await native.json()).toEqual(original.body)
    expect(await nativeTool(name, args)).toEqual({ body: original.body, isError: false })
  }
  const listScope = { title: scope.titleCode, direction: scope.direction, pageSize: 1 }
  expect(await nativeTool('list_differences', listScope)).toEqual(await source.tool(source.base, 'list_differences', listScope))
  for (const query of ['pageSize=4', 'pageSize=1&page=2&q=source', 'pageSize=6&title=specialized_sme&direction=missing_in_miit']) {
    const path = '/api/roster/differences?' + query
    const legacy = await http(path)
    const response = await app.request(path)
    expect(legacy.status, JSON.stringify(legacy.body)).toBe(200)
    expect(response.status, await response.clone().text()).toBe(200)
    expect(await response.json()).toEqual(legacy.body)
  }
}

export async function checkRestoredReceipts({ app, source, nativeTool }: ReceiptRestore) {
  const { seeded, firstRow, http, base, apiToken } = source
  const { batchId, receiptId, itemIndex, oldRecordId } = seeded.merged
  const batch = await firstRow<{ item_results: string }>(
    "SELECT item_results FROM import_batch WHERE id=$1 AND status='committed'", batchId)
  expect(JSON.parse(batch!.item_results)[itemIndex]).toMatchObject({
    kind: 'merge', detail: { lineage: { recordsFolded: [{ fromRecordId: oldRecordId }] } },
  })
  const grantBatchId = seeded.grantBatchId
  const { item_results: grantItems } = (await firstRow<{ item_results: string }>(
    "SELECT item_results FROM import_batch WHERE id=$1 AND status='committed'", grantBatchId))!
  const grantIndex = JSON.parse(grantItems).findIndex((item: { kind: string }) => item.kind === 'record_event')
  const selector = { batchId, source: 'private_batch', itemIndex, oldRecordId }
  const calls = [
    ['', 'get_roster_import_receipt', { receiptId }],
    ['/history', 'list_roster_import_receipts', { batchId, pageSize: 1 }],
    ['/items', 'list_roster_import_items', { batchId, pageSize: 1 }],
    ['/items', 'list_roster_import_items', { ...selector, projection: 'snapshot' }],
    ['/items', 'list_roster_import_items', { ...selector, projection: 'eventIds', pageSize: 1 }],
    ['/items', 'list_roster_import_items', { projection: 'snapshot', receiptId, source: 'redacted_receipt', itemIndex, oldRecordId }],
    ['/items', 'list_roster_import_items', { projection: 'qualification', batchId: grantBatchId, source: 'private_batch', itemIndex: grantIndex }],
  ] as const
  for (const [suffix, name, args] of calls) {
    const path = '/api/roster/import/receipts' + suffix + '?' + query(args)
    const expected = await http(path)
    expect(expected.status, path).toBe(200)
    const response = await app.request(path)
    const body = await response.json()
    expect(response.status, JSON.stringify({ path, body })).toBe(200)
    expect(body, path).toEqual(expected.body)
    expect(await nativeTool(name, args), name).toEqual({ isError: false, body: expected.body })
    if ('projection' in args && args.projection === 'snapshot') {
      if (args.source === 'private_batch') {
        expect(body).toMatchObject({ availability: 'available', storedRedacted: false, snapshot: { id: oldRecordId } })
      } else {
        expect(body).toMatchObject({ availability: 'not_retained', storedRedacted: true })
        expect(body).not.toHaveProperty('snapshot')
      }
    }
  }
  const bounded = '/api/roster/import/receipts/items?' + query({ ...selector, projection: 'snapshot', maxBytes: 1 })
  const expected = await http(bounded)
  const response = await app.request(bounded)
  expect(expected.status).toBe(413)
  expect(response.status).toBe(413)
  expect(await response.json()).toEqual(expected.body)

  const exportPath = '/api/export?title=specialized_sme&q=' + encodeURIComponent(seeded.marker)
  const workbookRows = async (response: Response) => {
    expect(response.status).toBe(200)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(await response.arrayBuffer())
    return workbook.getWorksheet('台账')!.getSheetValues()
  }
  const legacyRows = await workbookRows(await fetch(base + exportPath, { headers: { authorization: `Bearer ${apiToken}` } }))
  const nativeRows = await workbookRows(await app.request(exportPath))
  expect(nativeRows).toEqual(legacyRows)
  expect(JSON.stringify(nativeRows)).toContain('2021旧名')
}
