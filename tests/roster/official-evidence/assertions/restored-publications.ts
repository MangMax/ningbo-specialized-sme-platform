import { drizzle as drizzlePostgres } from 'drizzle-orm/node-postgres'
import { z } from 'zod'
import { readPostgresOfficialPlanFacts } from '../../../../layers/sme-roster/server/utils/official-evidence-postgres'
import { signInFixtureAdmin } from '../../../support/admin-auth'
import { expect } from 'vitest'
import type { ReceiptRestore } from '../fixtures/receipt-restore'

async function expectConcurrentReplay(send: () => Promise<Response>) {
  const responses = await Promise.all([send(), send()])
  const receipts = await Promise.all(responses.map(response => response.json()))
  expect(responses.map(response => response.status), JSON.stringify(receipts)).toEqual([200, 200])
  expect(receipts[0]).toEqual(receipts[1])
  return receipts[0]
}

const actor = { type: 'agent', id: 'native-evidence-review' }
const basis = '按原件更正原文'

export async function checkEvidenceCorrection({ app, source, post }: ReceiptRestore) {
  const { seeded, pgPool, http } = source
  const evidenceId = seeded.old.evidenceId
  const exactPath = '/api/roster/evidence/' + evidenceId
  const row = await (await app.request(exactPath)).json()
  expect(row).toEqual((await http(exactPath)).body)
  const { sourceDocumentId, revision, nameRaw, usccRaw, districtRaw, storedFileId, path, sha256: sourceHash, bytes, attachment, sectionKey, listNo, page, sourceBindingKnown } =
    (await readPostgresOfficialPlanFacts(drizzlePostgres({ client: pgPool }), { id: evidenceId }))!
  const change = { idempotencyKey: 'native-exact-evidence', actor, basis, operations: [{
    evidenceId, eventId: row.eventId, recordId: row.recordId, enterpriseId: row.enterpriseId,
    expectedVersion: row.version, expectedRowRevision: revision, coordinate: row.coordinate,
    publishedRow: { nameRaw: nameRaw + '（更正）', usccRaw, districtRaw, storedFileId, path, sha256: sourceHash, bytes, attachment,
      sectionKey, listNo, page, sourceBindingKnown, declaration: { kind: 'existing', sourceDocumentId, basis }, actor, basis },
  }] }
  const correction = (operation: string, body: unknown) => post('/api/roster/evidence/corrections/' + operation, body)
  const before = await http('/api/roster/evidence/corrections/preflight', change)
  expect(before.status, JSON.stringify(before.body)).toBe(200)
  const nativeBefore = await correction('preflight', change)
  const nativeCorrectionPlan = await nativeBefore.json()
  expect(nativeBefore.status, JSON.stringify(nativeCorrectionPlan)).toBe(200)
  expect(nativeCorrectionPlan).toEqual(before.body)
  const command = { request: change, planHash: nativeCorrectionPlan.planHash }
  const receipt = await expectConcurrentReplay(() => correction('commit', command))
  expect(receipt).toMatchObject({ status: 'committed', evidenceIds: [evidenceId], impact: { updated: 1, audit: 1 } })
  expect(await (await app.request(exactPath)).json()).toMatchObject({ evidenceId, event: { revision: row.event.revision + 1 } })
  const audit = await (await app.request(exactPath + '/audit')).json()
  expect(audit.rows.at(-1)).toMatchObject({ before: { row: { revision, nameRaw } }, after: { rowRevision: revision + 1 } })
  expect(await (await app.request('/api/roster/evidence/corrections/batches/' + change.idempotencyKey)).json()).toEqual(receipt)
  expect((await http(exactPath)).body).toEqual(row)
  // Match the source state again for later qualification parity on this owner.
  const sourceCorrection = await http('/api/roster/evidence/corrections/commit', command)
  expect(sourceCorrection.status, JSON.stringify(sourceCorrection.body)).toBe(200)
  expect(sourceCorrection.body).toMatchObject({ status: 'committed', evidenceIds: [evidenceId] })
  return change.operations[0]!.publishedRow
}

export async function checkAnnouncementIntake(
  { app, source, post, stage, snapshot, sql, logTail }: ReceiptRestore,
  correctedRow: Awaited<ReturnType<typeof checkEvidenceCorrection>>,
) {
  const { seeded, http, firstRow, sha256 } = source
  const intake = (await firstRow<{ id: number; digest: string }>(
    'SELECT id::int,digest FROM roster_announcement_intake WHERE idempotency_key=$1 AND removed_reason IS NULL AND receipt IS NOT NULL', seeded.marker))!
  const intakePath = `/api/roster/import/intake/${intake.id}`
  const sourceIntake = await http(intakePath)
  expect(sourceIntake.status).toBe(200)
  const originalIntake = await app.request(intakePath)
  expect(originalIntake.status).toBe(200)
  expect(await originalIntake.json()).toEqual(sourceIntake.body)
  const remove = (sourceDigest: string, reason: string) => post(intakePath + '/remove', { sourceDigest, reason })
  expect((await remove('a'.repeat(64), '旧摘要')).status).toBe(409)
  const removals = await Promise.all([remove(intake.digest, '撤下一版'), remove(intake.digest, '撤下另一版')])
  expect(removals.map(response => response.status).sort()).toEqual([200, 409])
  const result = await removals.find(response => response.ok)!.json()
  expect(await (await remove(intake.digest, result.removedReason)).json()).toEqual(result)
  const original = z.looseObject({ status: z.literal('supplemented') }).parse(sourceIntake.body)
  expect(await (await app.request(intakePath)).json()).toEqual({ ...original, status: 'removed', removedReason: result.removedReason })
  expect((await http(intakePath)).body).toEqual(sourceIntake.body)

  const stagedRequest = { idempotencyKey: 'native-announcement-staged', sourceKind: 'announcement',
    sourceIdentity: 'isolated-new-notice.xlsx', sourceSha256: null,
    payload: { announcement: { sourceDocument: { source: 'jxj', title: '合成新名单' },
      records: [{ enterprise: { name: '合成新企业' }, titleCode: 'specialized_sme', events: [] }] } } }
  const sourceStage = await http('/api/roster/import/commit', stagedRequest)
  expect(sourceStage.status, JSON.stringify(sourceStage.body)).toBe(200)
  expect(sourceStage.body).toMatchObject({ status: 'staged', rowCount: 1 })
  const staged = await expectConcurrentReplay(() => stage(stagedRequest))
  expect(staged).toEqual(sourceStage.body)
  const newIntakePath = '/api/roster/import/intake/' + staged.intakeId
  expect(await (await app.request(newIntakePath)).json()).toEqual((await http(newIntakePath)).body)
  expect((await stage({ ...stagedRequest, sourceIdentity: 'another-source.xlsx' })).status).toBe(409)
  expect((await stage({ ...snapshot, idempotencyKey: stagedRequest.idempotencyKey })).status).toBe(409)
  expect(sql("SELECT count(*) FROM business.enterprise WHERE name='合成新企业'")).toBe('0')

  const reviewStaged = (path: string, input: unknown) => post(path + '/supplement', input)
  const name = '合成新企业'
  const untypedReview = { sourceDigest: staged.sourceDigest, basis, rows: [{ action: 'create', fields: { name } }] }
  expect((await reviewStaged(newIntakePath, { ...untypedReview, rows: [{ action: 'same_subject', row: 0 }] })).status).toBe(422)
  const accepted = await reviewStaged(newIntakePath, untypedReview)
  const supplemented = await accepted.json()
  expect(accepted.status, JSON.stringify(supplemented)).toBe(200)
  expect(supplemented).toMatchObject({ status: 'supplemented', owners: [expect.any(Number)], sourceIds: [expect.any(Number)] })
  expect(await (await reviewStaged(newIntakePath, untypedReview)).json()).toEqual(supplemented)
  expect((await reviewStaged(newIntakePath, { ...untypedReview, basis: '不同人工核对' })).status).toBe(409)
  expect((await http(newIntakePath)).body).toMatchObject({ status: 'staged', receipt: null })

  const typedName = '合成类型化补充'
  const publishedRow = { ...correctedRow, nameRaw: typedName, usccRaw: null,
    attachment: null, sectionKey: '合成类型化补充清单', listNo: 998, declaration: { kind: 'independent', basis,
      sourceDocument: { source: 'jxj', title: '合成类型化原件', path: 'notice.txt', docNumber: null, issueDate: null } } }
  const typedRequest = { ...stagedRequest, idempotencyKey: 'native-typed-announcement', sourceIdentity: 'notice.txt', sourceSha256: sha256,
    payload: { announcement: { sourceDocument: { source: 'jxj', title: '合成类型化原件' }, records: [
      { enterprise: { name: typedName }, titleCode: 'specialized_sme', events: [
        { eventType: 'award', year: 2023, evidence: [{ sourceFile: 'notice.txt', attachment: null, listNo: 998, page: null, publishedRow }] },
      ] },
    ] } } }
  const nativeTypedStage = await stage(typedRequest)
  const typedIntake = await nativeTypedStage.json()
  expect(nativeTypedStage.status, JSON.stringify(typedIntake)).toBe(200)
  expect(typedIntake).toMatchObject({ officialEvidencePreflightRequired: true, status: 'staged' })
  const sourceTypedStage = await http('/api/roster/import/commit', typedRequest)
  expect(sourceTypedStage.status, JSON.stringify(sourceTypedStage.body)).toBe(200)
  const sourceTyped = z.object({ intakeId: z.number(), sourceDigest: z.string() }).parse(sourceTypedStage.body)
  const typedPath = '/api/roster/import/intake/' + typedIntake.intakeId
  const typedReview = { sourceDigest: typedIntake.sourceDigest, basis, rows: [{ action: 'create', fields: { name: typedName } }] }
  const typedBefore = await reviewStaged(typedPath, { ...typedReview, preflight: true })
  const typedPlan = await typedBefore.json()
  expect(typedBefore.status, JSON.stringify(typedPlan)).toBe(200)
  expect(typedPlan).toMatchObject({ conflicts: [], officialEvidencePlanHash: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect((await http('/api/roster/import/intake/' + sourceTyped.intakeId + '/supplement', { ...typedReview, preflight: true })).body).toEqual(typedPlan)
  expect((await (await app.request(typedPath)).json())).toMatchObject({ status: 'staged', receipt: null })
  const rejected = await reviewStaged(typedPath, { ...typedReview, officialEvidencePlanHash: 'a'.repeat(64) })
  const rejectedBody = await rejected.json()
  expect(rejected.status, rejected.ok ? undefined : logTail()).toBe(200)
  expect(rejectedBody).toMatchObject({ status: 'failed', items: [expect.objectContaining({ error: expect.objectContaining({ code: 'plan_mismatch' }) })] })
  expect(sql("SELECT count(*) FROM business.enterprise WHERE name='合成类型化补充'")).toBe('0')
  const reviewedTyped = { ...typedReview, officialEvidencePlanHash: typedPlan.officialEvidencePlanHash }
  const typedReceipt = await expectConcurrentReplay(() => reviewStaged(typedPath, reviewedTyped))
  expect(typedReceipt).toMatchObject({ status: 'supplemented', sourceIds: [expect.any(Number)], qualificationReadback: { status: 'captured' } })
  const typedItem = typedReceipt.items.find((item: {kind: string}) => item.kind === 'record_event')
  const published = await app.request('/api/roster/evidence/' + typedItem.detail.evidence[0] + '?official=latest')
  expect(published.status).toBe(200)
  expect(await published.json()).toMatchObject({ enterpriseId: typedReceipt.owners[0], official: { row: { nameRaw: typedName, listNo: 998 } } })
}

export async function checkEventAndDecision(fixture: ReceiptRestore) {
  const { app, source: { base, http }, nativeTool, event, logTail } = fixture
  const { scope, legacyDecision, activeScope, activeDecisionId, archiveCoordinates } = fixture
  const eventPath = '/api/roster/events/' + event.id
  const legacyEvent = await http(eventPath)
  const eventBefore = z.object({ event: z.object({ revision: z.number(), batchSeq: z.number().nullable() }),
    record: z.object({ id: z.number(), enterpriseId: z.number() }) }).parse(legacyEvent.body)
  const priorNative = await (await app.request(eventPath)).json()
  const eventRequest = {
    idempotencyKey: 'native-event-correction', sourceIdentity: '合成原件', actor, basis,
    operations: [{ eventId: event.id, recordId: eventBefore.record.id, enterpriseId: eventBefore.record.enterpriseId,
      expectedRevision: eventBefore.event.revision, patch: { batchSeq: (eventBefore.event.batchSeq ?? 0) + 42 } }],
  }
  // The correction and decision plans bind the authenticated actor across transports.
  const sourceAdmin = await signInFixtureAdmin(base)
  const restoredAdmin = await app.signInAdmin()
  const eventRoot = '/api/roster/events/corrections/'
  const nativeEventCommand = (action: string, body: unknown) => app.request(eventRoot + action, {
    method: 'POST', headers: restoredAdmin.headers, body: JSON.stringify(body),
  })
  const proof = z.object({ stage: z.string(), status: z.literal('captured'), target: z.object({ enterpriseId: z.number() }),
    assessment: z.object({ assessmentVersion: z.literal('enterprise-qualification-407-v1'), ruleVersion: z.literal('current-roster-116-v8'),
      titles: z.array(z.unknown()).length(3) }) })
  const legacyEventPlan = await http(eventRoot + 'preflight', eventRequest, sourceAdmin.headers)
  const nativeEventPlanResponse = await nativeEventCommand('preflight', eventRequest)
  const nativeEventPlan = await nativeEventPlanResponse.json()
  expect(legacyEventPlan.status, JSON.stringify(legacyEventPlan.body)).toBe(200)
  expect(nativeEventPlanResponse.status, JSON.stringify(nativeEventPlan)).toBe(200)
  expect(nativeEventPlan).toMatchObject({ targets: z.object({ targets: z.array(z.unknown()) }).parse(legacyEventPlan.body).targets })
  expect(nativeEventPlan.planHash).toEqual(z.object({ planHash: z.string() }).parse(legacyEventPlan.body).planHash)
  expect(proof.parse(nativeEventPlan.qualificationReadback)).toEqual(proof.parse(z.object({ qualificationReadback: z.unknown() }).parse(legacyEventPlan.body).qualificationReadback))
  expect(await nativeTool('preflight_event_corrections', eventRequest, restoredAdmin.headers)).toEqual({ body: nativeEventPlan, isError: false })
  const eventCommand = { request: eventRequest, planHash: nativeEventPlan.planHash }
  const legacyEventCommit = await http(eventRoot + 'commit', eventCommand, sourceAdmin.headers)
  const eventReceipt = await expectConcurrentReplay(() => nativeEventCommand('commit', eventCommand))
  expect(legacyEventCommit.status, JSON.stringify(legacyEventCommit.body)).toBe(200)
  expect(proof.parse(eventReceipt.qualificationReadback)).toEqual(proof.parse(z.object({ qualificationReadback: z.unknown() }).parse(legacyEventCommit.body).qualificationReadback))
  expect(await nativeTool('commit_event_corrections', eventCommand, restoredAdmin.headers)).toEqual({ body: eventReceipt, isError: false })
  const corrected = await (await app.request(eventPath)).json()
  expect(corrected.event).toMatchObject({ id: event.id, revision: eventBefore.event.revision + 1, batchSeq: eventRequest.operations[0]!.patch.batchSeq })
  expect(corrected.evidence).toEqual(priorNative.evidence)
  const eventAudit = await (await app.request(eventPath + '/audit')).json()
  expect(eventAudit.rows).toEqual([expect.objectContaining({ eventId: event.id, before: priorNative.event, after: corrected.event })])

  const decisionRoot = '/api/roster/decision-lifecycle/'
  const decide = (action: string, body: unknown) => app.request(decisionRoot + action, { method: 'POST', headers: restoredAdmin.headers, body: JSON.stringify(body) })
  const migration = { ...legacyDecision, ...activeScope, expectedCurrentId: activeDecisionId, idempotencyKey: 'native-qualification-decision',
    decision: { status: 'confirmed_reason', reasonCode: 'moved_in', measureCode: 'record_moved_in', verificationStatus: 'confirmed',
      evidenceQueryId: archiveCoordinates.queryId, evidenceRelationId: archiveCoordinates.relationId, movedIn: { city: '南通' },
      currentQualification: { titleCode: scope.titleCode, validFrom: '2025-07-22T00:00:00Z', validUntil: '2028-07-22T00:00:00Z',
        basis: '合成独立资格', publicationCheck: { status: 'not_found', scope: '合成公布范围' } } } }
  const legacyPlan = await http(decisionRoot + 'qualification-preflight', migration, sourceAdmin.headers)
  expect(legacyPlan.status, JSON.stringify(legacyPlan.body)).toBe(200)
  const pgPreview = await decide('qualification-preflight', migration)
  const pgPlan = await pgPreview.json()
  expect(pgPreview.status, JSON.stringify(pgPlan)).toBe(200)
  expect(pgPlan).toEqual(legacyPlan.body)
  const qualifiedCommand = { command: migration, planHash: pgPlan.planHash }
  expect((await decide('qualification-commit', { ...qualifiedCommand, planHash: '0'.repeat(64) })).status).toBe(409)
  const decided = await decide('qualification-commit', qualifiedCommand)
  const qualificationReceipt = await decided.json()
  const commitDiagnostic = decided.ok ? undefined : JSON.stringify(qualificationReceipt) + '\n' + logTail()
  expect(decided.status, commitDiagnostic).toBe(200)
  expect(await nativeTool('commit_qualification_decision', qualifiedCommand, restoredAdmin.headers)).toEqual({ body: qualificationReceipt, isError: false })
  const decisionsPath = decisionRoot + 'current?' + new URLSearchParams(Object.entries(activeScope).map(([key,value]) => [key,String(value)]))
  const qualificationDecision = await (await app.request(decisionsPath)).json()
  expect(qualificationDecision).toMatchObject({ versionId: qualificationReceipt.versionId,
    current: { ...activeScope, evidenceQueryId: archiveCoordinates.queryId,
      evidenceRelationId: archiveCoordinates.relationId, currentQualification: migration.decision.currentQualification } })
  const withdrawalCommand = { ...activeScope, action: 'withdraw', expectedCurrentId: qualificationReceipt.versionId,
    idempotencyKey: 'native-qualification-withdraw', actor, basis, ruleVersion: legacyDecision.ruleVersion, effectiveAt: legacyDecision.effectiveAt }
  const cancelledDecision = await nativeTool('save_difference_decision', withdrawalCommand)
  expect(cancelledDecision).toMatchObject({ isError: false, body: { action: 'withdraw', previousId: qualificationReceipt.versionId, currentId: null } })
  expect(await (await app.request(decisionsPath)).json()).toMatchObject({ current: null })
}
