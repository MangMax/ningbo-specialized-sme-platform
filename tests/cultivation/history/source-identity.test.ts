import { expect, it } from 'vitest'
import { matchCultivation } from '../../../layers/cultivation/server/source'

it('matches multiple memberships without inventing applications and never assigns orphan details by name or round', () => {
  const owners = new Map([
    ['91330200000000000E', new Set([21])],
    ['91330200000000003P', new Set([23])],
    ['91330200000000002L', new Set([24, 25])],
  ])
  const member = { creditCode: '９１３３０２00000000000Ｅ', batch: null, remark: null }
  const detail = {
    roundNumber: 1, conductedAt: null, issueDescription: null,
    nextStepSuggestion: null, organizerOpinion: null, departmentOpinion: null,
  }
  const result = matchCultivation({
    memberships: [
      { ...member, sourceId: '1', libraryCode: '5' },
      { ...member, sourceId: '2', libraryCode: '3' },
    ],
    applications: [
      { sourceId: 1, creditCode: '91330200000000003P', declareYear: 2025 },
      { sourceId: 2, creditCode: '91330200000000002L', declareYear: 2026 },
      { sourceId: 3, creditCode: null, declareYear: 2027 },
    ],
    sessions: [1, 2, 3, 42, null].map((applicationId, i) => ({ ...detail, creditCode: '91330200000000003P', sourceId: i + 1, applicationId })),
  }, owners)
  expect(result.memberships).toMatchObject([{ sourceId: '1', enterpriseId: 21 }, { sourceId: '2', enterpriseId: 21 }])
  expect(result.applications).toEqual([{ sourceId: 1, enterpriseId: 23, declareYear: 2025 }])
  expect(result.sessions).toEqual([{ ...detail, sourceId: 1, applicationId: 1 }])
})
