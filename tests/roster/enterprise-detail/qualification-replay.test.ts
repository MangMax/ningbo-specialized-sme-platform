import { preflightPostgresEventCorrections, commitPostgresEventCorrections } from '../../../layers/sme-roster/server/utils/roster-event-correction-postgres'
import { expect, it } from 'vitest'
import { planLegacyEnterpriseDirectory, updateLegacyEnterpriseDirectoryBatch } from '../../../layers/core/server/utils/legacy-enterprise-directory'
import { readPostgresRosterEnterpriseDetail } from '../../../layers/sme-roster/lib/roster/enterprise-detail-postgres'
import { useIsolatedPostgresCases } from '../../support/isolated-postgres-cases'
import { submitSyntheticRecognizedCollection } from '../fixtures/recognized-source'
import * as s from '../fixtures/postgres-tables'

const openDatabase = useIsolatedPostgresCases()

it('keeps corrected publication cycles and platform evidence through a rename and repeated directory pull', async () => {
  const db = openDatabase()
  const uscc = '91330200000000000E'
  const original = '合成原名企业'
  const [owner] = await db.insert(s.enterprise).values({ name: original, nameNorm: original, usccNorm: uscc, city: '宁波市' }).returning()
  const enterpriseId = owner!.id
  const [record] = await db.insert(s.record).values({ enterpriseId, titleCode: 'innovative_sme', source: 'jxj', nameRaw: original }).returning()
  const createdAt = '2025-01-01T00:00:00Z'
  const [batch] = await db.insert(s.importBatch).values({ idempotencyKey: 'announcement', sourceKind: 'announcement', sourceIdentity: original, status: 'committed', createdAt }).returning()
  for (const [year, page] of [[2019, 1], [2021, 2]] as const) {
    const [event] = await db.insert(s.recordEvent).values({ recordId: record!.id, eventType: 'award', year, batchSeq: page, decidedYear: year }).returning()
    const path = '合成公布名单.pdf'
    const [row] = await db.insert(s.recordEvidence).values({ recordEventId: event!.id, sourceFile: path, listNo: page, page }).returning()
    await db.insert(s.officialEvidenceRowRevision).values({
      evidenceId: row!.id, eventId: event!.id, revision: 1, capturedRecordId: record!.id, capturedEnterpriseId: enterpriseId,
      nameRaw: original, path, page, listNo: page, sourceBindingKnown: 0, actor: JSON.stringify({ type: 'agent', id: 'fixture' }),
      basis: '合成公告', commandKind: 'import', importBatchId: batch!.id, createdAt,
    })
    if (page === 2) {
      const correction = {
        idempotencyKey: 'correct-year', sourceIdentity: path, actor: { type: 'user' as const, id: 'fixture' }, basis: '核对公布年份',
        operations: [{ enterpriseId, recordId: record!.id, eventId: event!.id, expectedRevision: 1, patch: { year: 2022, decidedYear: 2022 } }],
      }
      const plan = await db.transaction(tx => preflightPostgresEventCorrections(tx, correction))
      if (!('planHash' in plan) || typeof plan.planHash !== 'string') throw new Error('Missing correction plan')
      const { planHash } = plan
      await db.transaction(tx => commitPostgresEventCorrections(tx, correction, planHash))
    }
  }
  await submitSyntheticRecognizedCollection(db, { rdjb: '2', queriedAt: createdAt, rows: [{ enterpriseId,
    raw: { id: 'directory', qymc: original, tyshxydm: uscc, rdjb: '2', rdtime: '2025-01-01', rddqrq: '2027-12-31', sfyx: '1', szsmc: '宁波市' },
  }] })
  const read = () => readPostgresRosterEnterpriseDetail(db, enterpriseId, Date.parse('2026-10-01T00:00:00Z'))
  const before = (await read())!
  expect(before.publishedPresentation).toMatchObject({ availability: 'available', facts: [{ nameRaw: original }, { nameRaw: original }] })
  const rows = [{ credit_code: uscc, enterprise_name: '合成更名企业', registered_place: null, county: null, region: null, industry_code: null }]
  for (const updated of [1, 0]) {
    const result = await db.transaction(async tx => {
      const plan = await planLegacyEnterpriseDirectory(tx, rows)
      return updateLegacyEnterpriseDirectoryBatch(tx, plan, [...plan.matches], { jobId: crypto.randomUUID(), actor: { type: 'user', id: 'admin:fixture' } })
    })
    expect(result.updated).toBe(updated)
    const detail = (await read())!
    expect(detail.enterprise.name).toBe('合成更名企业')
    expect(detail.events).toEqual(before.events)
    expect(detail.evidence).toEqual(before.evidence)
    expect(detail.publishedPresentation).toEqual(before.publishedPresentation)
    expect(detail.businessTimeline).toEqual(before.businessTimeline)
    expect(detail.events.map(event => event.year)).toEqual([2019, 2022])
    expect(detail.businessTimeline.sources[1]!.events).toHaveLength(1)
    expect(detail.qualificationAssessment.titles.find(row => row.titleCode === 'specialized_sme')?.effectiveQualification)
      .toMatchObject({ status: 'effective', source: { source: 'recognized_list', platformName: original } })
  }
})
