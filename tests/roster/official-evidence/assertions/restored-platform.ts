import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import { z } from 'zod'
import { runPlatformLiveQuery } from '../../../../layers/sme-roster/server/utils/platform-live-query'
import { recognizedResultToImport } from '../../../../layers/sme-roster/lib/platform/recognized-evidence'
import type { ReceiptRestore } from '../fixtures/receipt-restore'

export async function checkExportImport({ source: { http }, app, snapshot, nativeTool, sql, preflight, stage }: ReceiptRestore) {
  const exportRequest = { ...snapshot, idempotencyKey: 'postgres-new-export', sourceIdentity: 'new-platform-export.xlsx',
    payload: { exportSnapshot: { ...snapshot.payload.exportSnapshot, year: 2027, sha256: 'c'.repeat(64) } } }
  const expectedPreview = await http('/api/roster/import/preflight', exportRequest)
  const nativePreview = await preflight(exportRequest)
  const nativePlan = await nativePreview.json()
  expect(nativePreview.status, JSON.stringify(nativePlan)).toBe(200)
  expect(nativePlan.preflight).toEqual(z.object({ preflight: z.unknown() }).parse(expectedPreview.body).preflight)
  expect(nativePlan.preflight.add).toBe(1)
  const attempts = await Promise.all([stage(exportRequest), stage(exportRequest)])
  const committed = await Promise.all(attempts.map(response => response.json()))
  expect(attempts.map(response => response.status), JSON.stringify(committed)).toEqual([200, 200])
  expect(committed[0]).toEqual(committed[1])
  expect(committed[0]).toMatchObject({ status: 'committed', summary: { written: 2, skipped: 0, failed: 0 }, items: [{ detail: { rows: [expect.any(Number)] } }] })
  expect(sql('SELECT count(*) FROM business.platform_export_batch WHERE year=2027')).toBe('1')
  const receipt = await app.request(`/api/roster/import/receipts/history?batchId=${committed[0].batchId}`)
  expect(receipt.status).toBe(200)
  expect(await receipt.json()).toMatchObject({ rows: expect.arrayContaining([expect.objectContaining({ status: 'committed' })]) })
  expect(await nativeTool('save_roster_batch', exportRequest)).toEqual({ isError: false, body: committed[0] })
}

export async function checkPlatformArchive({ app, source: { http }, event, nativeTool, sql, preflight, stage, logTail }: ReceiptRestore) {
  const recognizedSource = { id: 'pg-new-recognized', qymc: '合成原始认定', whpcyear: '2026', rdjb: '2', fieldType: 2, fieldNull: null }
  const live = await runPlatformLiveQuery({ source: 'queryBusList', name: recognizedSource.qymc, rdjb: ['2'], rawDataVersion: 1, pageSize: 1 }, {
    cookie: 'sid=synthetic', transport: { fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({
      zrarData: { grid: { businessGrid: { pageSet: [recognizedSource], page: 1, pageSize: 1, maxCount: 1, maxPage: 1 } } },
    }) }) },
  })
  expect(live.status).toBe('success')
  const recognized = recognizedResultToImport(live)
  const archiveQuery = (kind: 'business_list' | 'apply_list') => ({
    interface: kind, titleCode: 'specialized_sme', rdjb: '2', queryKey: event.uscc, queriedAt: '2026-10-10T01:00:00Z', status: 'success',
    rawResponse: JSON.stringify({ original: kind, flag: true, n: 1, blank: null }),
    relations: [{ sequenceNo: 1, relationKey: 'pg-new-' + kind, nameRaw: '合成原值', usccRaw: event.uscc, status: '有效',
      rawFields: { id: 'pg-new-' + kind, qymc: '合成原值', tyshxydm: event.uscc, rdjb: '2', cszt: '有效', other: { n: 1, flag: true, nil: null } } }],
  })
  const archiveRequest = { idempotencyKey: 'native-platform-all-sources', sourceKind: 'platform_archive', sourceIdentity: 'isolated-platform-archive',
    payload: { platformQueries: [archiveQuery('business_list'), archiveQuery('apply_list'), recognized] } }
  const plannedArchive = await preflight(archiveRequest)
  expect(plannedArchive.status).toBe(200)
  expect(await plannedArchive.json()).toMatchObject({ status: 'preflight', preflight: { add: 3, conflicts: [] } })
  const savedArchive = await stage(archiveRequest)
  const archiveReceipt = await savedArchive.json()
  expect(savedArchive.status, JSON.stringify(archiveReceipt) + (savedArchive.ok ? '' : logTail())).toBe(200)
  expect(archiveReceipt).toMatchObject({ status: 'committed', summary: { written: 6,
    platformFields: { status: 'ready', eligibleVersions: 3, observationsChecked: 3 } } })
  const sourceArchive = await http('/api/roster/import/commit', archiveRequest)
  expect(sourceArchive.status, JSON.stringify(sourceArchive.body)).toBe(200)
  expect(sourceArchive.body).toMatchObject({ status: 'committed', summary: archiveReceipt.summary })
  const sourceIdentities = sql(`SELECT c.interface, c.public_id, o.public_id
    FROM business.platform_collection c JOIN business.platform_business_observation o ON o.collection_id=c.id
    WHERE o.source_relation_key LIKE 'pg-new-%' ORDER BY c.interface`).split('\n')
  expect(sourceIdentities.map(row => row.split('|')[0])).toEqual(['apply_list', 'business_list', 'recognized_list'])
  const conflict = structuredClone(archiveRequest)
  conflict.idempotencyKey = 'native-conflicting-archive'
  const conflictingQuery = { ...conflict.payload.platformQueries[0]!, rawResponse: '{"replacement":true}' }
  conflict.payload.platformQueries = [conflictingQuery]
  const rejectedArchive = await stage(conflict)
  expect(await rejectedArchive.json()).toMatchObject({ status: 'failed', items: [expect.objectContaining({
    error: expect.objectContaining({ code: 'query_replay_offline' }),
  })] })
  expect(await nativeTool('save_roster_batch', archiveRequest)).toMatchObject({ isError: false, body: { status:'committed', batchId: archiveReceipt.batchId } })

  const rosterDetailPath = '/api/roster/enterprises/' + event.enterpriseId
  const updatedDetail = await app.request(rosterDetailPath)
  const typedDetail = await updatedDetail.json()
  expect(updatedDetail.status, JSON.stringify(typedDetail)).toBe(200)
  expect(typedDetail).toMatchObject({ platform: {
    queries: expect.arrayContaining([expect.objectContaining({ interface:'apply_list',relationCount:1 }),
      expect.objectContaining({ interface:'business_list',relationCount:1 })]),
    relations: expect.arrayContaining([expect.objectContaining({ nameRaw:'合成原值', status:'有效', verificationStatus:'confirmed' })]),
  } })
  return { archiveRequest, aliasSource: archiveQuery('business_list') }
}

export async function checkSnapshotRetry({ createSnapshotApp, event, pgBin, sql }: ReceiptRestore) {
  const snapshotApp = createSnapshotApp()
  try {
    await snapshotApp.start()
    const send = (request:unknown) => snapshotApp.request('/api/roster/difference-snapshots',{
      method:'POST',body:JSON.stringify(request),
    })
    const create = { action:'create',clientRequestId:'native-verified-snapshot',enterpriseIds:[event.enterpriseId] }
    const [first,duplicate] = await Promise.all([send(create),send(create)])
    const metadata = await first.json()
    expect(first.status,JSON.stringify(metadata)).toBe(202)
    expect(duplicate.status).toBe(202)
    expect(await duplicate.json()).toMatchObject({ id:metadata.id })
    expect((await send({...create,enterpriseIds:[999999]})).status).toBe(409)
    const backup = metadata.params.backup
    expect(createHash('sha256').update(readFileSync(backup.path)).digest('hex')).toBe(backup.sha256)
    const jobs = execFileSync(join(pgBin, 'pg_restore'), ['--data-only','--schema=business','--table=job','--file=-',backup.path]).toString()
    expect(jobs).toContain('COPY business.job')
    expect(jobs).not.toContain(metadata.id)
    const settled = await snapshotApp.terminal(metadata.id)
    expect(settled).toMatchObject({ state:'done',result:{ completeness:'complete',
      counts:{ enterprises:1,requests:7,rows:0,unfinished:0 },
    } })
    const task = await snapshotApp.request('/api/task-center/'+metadata.id)
    expect(task.status).toBe(200)
    expect(await task.json()).toMatchObject({ snapshot:{ enterprises:1,requests:7,rows:0,unfinished:0,positions:[] } })
    const nativeRows = () => sql(`SELECT count(*) FROM business.import_batch
      WHERE source_identity='collection:${metadata.id}' AND status='committed'`)
    expect(nativeRows()).toBe('7')
    const retried = await send({action:'retry',jobId:metadata.id})
    expect(retried.status).toBe(202)
    expect(await snapshotApp.terminal(metadata.id)).toMatchObject({ state:'done',result:{ attempt:2,counts:{ requests:7 } } })
    expect(nativeRows()).toBe('7')
    appendFileSync(backup.path,'altered isolated backup')
    expect((await send({action:'retry',jobId:metadata.id})).status).toBe(409)
  } finally { await snapshotApp.close() }
}

export async function checkEnterpriseMerge({ app, event, nativeTool, post, preflight, stage }: ReceiptRestore) {
  const subjects = []
  for (const name of ['合成查证主体一','合成查证主体二']) {
    const created = await post('/api/core/enterprises', { name })
    expect(created.status).toBe(200)
    subjects.push({ ...(await created.json()), name })
  }
  const uscc = '913302017133602847'
  const repairs = subjects.map(subject=>({enterpriseId:subject.id,uscc,
    source:{url:'https://registry.example.test/enterprise',checkedOn:'2026-11-20',basis:'合成公开主体证据',name:subject.name} }))
  const repair = { idempotencyKey:'native-uscc-backfill',sourceKind:'alias_evidence',sourceIdentity:'checked registry',
    payload:{usccBackfills:repairs} }
  const rollback = await stage({...repair,idempotencyKey:'native-uscc-backfill-overlap'})
  expect(rollback.status).toBe(200)
  expect(await rollback.json()).toMatchObject({ status:'failed',summary:{written:0,failed:2},
    items:[{error:{code:'commit_rolled_back'}},{error:{code:'uscc_taken'}}] })
  const codeOf = async (id:number) => (await (await app.request('/api/core/enterprises/'+id+'/details')).json()).uscc
  expect(await codeOf(subjects[0].id)).toBeNull()
  expect(await codeOf(subjects[1].id)).toBeNull()
  const backfillCommand = {...repair,payload:{usccBackfills:[repairs[0]]}}
  const previewBackfill = await preflight(backfillCommand)
  expect(await previewBackfill.json()).toMatchObject({status:'preflight',preflight:{update:1,conflicts:[]}})
  const committedBackfill = await stage(backfillCommand)
  const backfillReceipt = await committedBackfill.json()
  expect(backfillReceipt).toMatchObject({status:'committed',summary:{written:1},items:[{detail:{lineage:{previousUscc:null,source:repairs[0]!.source}}}]})
  expect(await codeOf(subjects[0].id)).toBe(uscc)
  expect(await codeOf(subjects[1].id)).toBeNull()
  expect(await nativeTool('save_roster_batch',backfillCommand)).toMatchObject({isError:false,body:backfillReceipt})
  const mergedImport = { ...repair, idempotencyKey:'native-mixed-rollback',
    payload:{ ...repair.payload, aliases:[{ uscc:event.uscc,name:'合成同批别名',sourceKind:'manual',verificationStatus:'confirmed' }] } }
  const failedMixed = await (await stage(mergedImport)).json()
  expect(failedMixed).toMatchObject({status:'failed',summary:{written:0},
    items:[{kind:'alias',error:{code:'commit_rolled_back'}},{kind:'uscc_backfill'},{kind:'uscc_backfill'}]})
  const rolledBackId = Number(failedMixed.items[0].ref.slice('alias:'.length))
  const mixedOwner = failedMixed.items[0].detail.enterpriseId
  expect((await app.request('/api/roster/enterprises/'+mixedOwner+'/aliases/'+rolledBackId)).status).toBe(404)
  const mixedCommand = { ...mergedImport,idempotencyKey:'native-mixed-commit',
    payload:{ ...mergedImport.payload,usccBackfills:[{...repairs[1],uscc:'91330201000207415U'}] } }
  const mixedPreview = await nativeTool('preflight_roster_batch',mixedCommand)
  expect(mixedPreview.body).toMatchObject({status:'preflight',preflight:{add:1,update:1,conflicts:[]}})
  expect(await codeOf(subjects[1].id)).toBeNull()
  const mixedCommitted = await (await stage(mixedCommand)).json()
  expect(mixedCommitted).toMatchObject({status:'committed',summary:{written:2},items:[{kind:'alias'},{kind:'uscc_backfill'}]})
  expect(await codeOf(subjects[1].id)).toBe('91330201000207415U')
  expect(await nativeTool('save_roster_batch',mixedCommand)).toMatchObject({isError:false,body:mixedCommitted})
  const mergeRequest = { ...repair,idempotencyKey:'native-direct-roster-merge',
    payload:{merges:[{fromEnterpriseId:subjects[1].id,intoUscc:uscc,sourceKind:'manual'}]} }
  const plannedMerge = await nativeTool('preflight_roster_batch',mergeRequest)
  expect(plannedMerge.body).toMatchObject({status:'preflight',preflight:{update:1,remove:1,conflicts:[]}})
  const merged = await (await stage(mergeRequest)).json()
  expect(merged).toMatchObject({status:'committed',items:[{kind:'merge',detail:{lineage:{fromEnterpriseId:subjects[1].id,
    intoEnterpriseId:subjects[0].id}}}]})
  const mergedSource = await app.request('/api/core/enterprises/'+subjects[1].id+'/details')
  expect(await mergedSource.json()).toMatchObject({id:subjects[1].id,mergedInto:subjects[0].id,uscc:'91330201000207415U'})
  expect(await nativeTool('save_roster_batch',mergeRequest)).toMatchObject({isError:false,body:merged})
}

export async function checkAliasEvidence(
  { app, event, nativeTool, stage }: ReceiptRestore,
  { archiveRequest, aliasSource }: Awaited<ReturnType<typeof checkPlatformArchive>>,
) {
  const alias = { uscc:event.uscc,name:'合成原值',sourceKind:'platform_business',verificationStatus:'confirmed',
    sourceRelationRef:{ interface:aliasSource.interface,queryKey:aliasSource.queryKey,rdjb:aliasSource.rdjb,
      queriedAt:aliasSource.queriedAt,sequenceNo:1,relationKey:aliasSource.relations[0]!.relationKey } }
  const aliasRequest = { idempotencyKey:'native-platform-alias',sourceKind:'alias_evidence',
    sourceIdentity:'synthetic-platform-alias',payload:{aliases:[alias]} }
  expect((await nativeTool('preflight_roster_batch',aliasRequest)).body).toMatchObject({
    status:'preflight',preflight:{add:1,conflicts:[]} })
  const aliasReceipt = await (await stage(aliasRequest)).json()
  expect(aliasReceipt).toMatchObject({status:'committed',summary:{written:1},items:[{kind:'alias',detail:{rowsWritten:1}}]})
  const aliasId = Number(aliasReceipt.items[0].ref.slice('alias:'.length))
  const aliasOwner = aliasReceipt.items[0].detail.enterpriseId
  const aliasRead = await app.request('/api/roster/enterprises/'+aliasOwner+'/aliases/'+aliasId)
  expect(await aliasRead.json()).toMatchObject({ id:aliasId,name:alias.name,verificationStatus:'confirmed' })
  const mismatch = { ...aliasRequest,idempotencyKey:'native-platform-alias-mismatch',
    payload:{aliases:[{...alias,name:'非该条证据的名称'}]} }
  expect((await nativeTool('save_roster_batch',mismatch)).body).toMatchObject({
    status:'failed',items:[{error:{code:'alias_source_evidence_mismatch'}}] })
  const repeatAlias = { ...aliasRequest,idempotencyKey:'native-platform-alias-repeat' }
  expect(await (await stage(repeatAlias)).json()).toMatchObject({status:'committed',summary:{written:0,skipped:1}})
  const secondArchive = { ...archiveRequest,idempotencyKey:'native-archive-nul-retry',
    payload:{platformQueries:[{ ...aliasSource,queriedAt:'2026-10-10T02:00:00Z',
      rawResponse:'before\u0000after',relations:[] }]} }
  const nulReceipt = await (await stage(secondArchive)).json()
  expect(nulReceipt).toMatchObject({status:'committed',summary:{written:1}})
  expect(await (await stage(secondArchive)).json()).toEqual(nulReceipt)
  const { queriedAt: _otherTime, ...unscopedRef } = alias.sourceRelationRef
  const ambiguousAlias = { ...aliasRequest,idempotencyKey:'native-ambiguous-platform-reference',
    payload:{aliases:[{ ...alias,sourceRelationRef:unscopedRef }]} }
  expect((await nativeTool('preflight_roster_batch',ambiguousAlias)).body).toMatchObject({
    status:'preflight',preflight:{add:0,conflicts:[{error:{code:'relation_ref_ambiguous'}}]} })
}

export async function checkHistoricalQuery({ app, event, nativeTool, preflight, stage, logTail }: ReceiptRestore) {
  const legacyRow = { id:'native-legacy-page-row',rdjb:'2',qymc:'合成分页主体',tyshxydm:event.uscc }
  const queriedAt = '2026-10-10T08:12:00.000Z'
  const legacyQuery = { interface:'business_list',queryKey:event.uscc,rdjb:'1,2,3',queriedAt,status:'success',
    rawResponse:'synthetic-legacy-original',relations:[{ sequenceNo:1,relationKey:legacyRow.id,rawFields:legacyRow }] }
  const historical = await stage({ idempotencyKey:'native-legacy-page-original',sourceKind:'platform_archive',
    sourceIdentity:'synthetic-legacy-original',payload:{platformQueries:[legacyQuery]} })
  const originalReceipt = await historical.json()
  expect(historical.status, JSON.stringify(originalReceipt) + (historical.ok ? '' : '\n' + app.output + logTail())).toBe(200)
  expect(originalReceipt).toMatchObject({status:'committed'})
  const queryId = Number(originalReceipt.items[0].ref.slice('query:'.length))
  const pagination = { source:'businessList',status:'success',effectiveConditions:{uscc:event.uscc,combination:'and'},
    titleScope:{mode:'selected',rdjb:['1','2','3']},queriedAt,completedAt:'2026-10-10T08:13:00.000Z',
    rows:[legacyRow],pages:['1','2','3'].map(rdjb=>({source:'businessList',rdjb,page:1,status:'success',
      fetchedCount:rdjb==='2' ? 1 : 0,declaredTotal:rdjb==='2' ? 1 : 0,error:null})),
    fetchedCount:1,declaredTotal:1,completeness:'complete',fullRange:true,unfinished:[],error:null,
    limits:{maxRequests:100,maxRows:5000,maxDurationMs:60000,pageSize:50} }
  const provenanceInput = { queryId,interface:'business_list',queryKey:event.uscc,rdjb:'1,2,3',queriedAt,
    sourceIdentity:'synthetic-legacy-pages.json',sourceSha256:'f'.repeat(64),segmentIndex:0,
    collection:pagination,relations:[{sequenceNo:1,relationKey:legacyRow.id,rawFields:legacyRow}] }
  const provenance = { idempotencyKey:'native-legacy-page-provenance',sourceKind:'platform_archive',
    sourceIdentity:'synthetic-legacy-pages.json',payload:{platformLegacyProvenance:[provenanceInput]} }
  const legacyPlanResponse = await preflight(provenance)
  expect(legacyPlanResponse.status).toBe(400)
  expect(await legacyPlanResponse.text()).toContain('platformLegacyProvenance 已停用')
  expect((await stage(provenance)).status).toBe(400)
  const history = await nativeTool('list_platform_queries', { queryId })
  expect(history).toMatchObject({ isError: false, body: { rows: [{ query: { id: queryId }, relations: [{ relationKey: legacyRow.id }] }] } })
}
