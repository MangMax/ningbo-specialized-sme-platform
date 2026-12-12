import { legacyEnterpriseUscc, withLegacyEnterpriseSource } from '../../core/server/public'

interface Membership {
  sourceId: string
  creditCode: string | null
  libraryCode: string | null
  batch: string | null
  remark: string | null
}
interface Application {
  sourceId: number
  creditCode: string | null
  declareYear: number | null
}
interface Session {
  creditCode: string | null
  sourceId: number
  applicationId: number | null
  roundNumber: number | null
  conductedAt: string | null
  issueDescription: string | null
  nextStepSuggestion: string | null
  organizerOpinion: string | null
  departmentOpinion: string | null
}

export interface CultivationSource {
  memberships: Membership[]
  applications: Application[]
  sessions: Session[]
}

export function readCultivationSource(signal: AbortSignal): Promise<CultivationSource> {
  return withLegacyEnterpriseSource(signal, async query => ({
    memberships: await query<Membership>(`
      SELECT CAST(id AS CHAR) AS sourceId, credit_code AS creditCode, cultivation_library AS libraryCode,
        little_giant_batch AS batch, xiaojuren_remark AS remark
      FROM enterprise_cultivation_info ORDER BY id`),
    applications: await query<Application>(`
      SELECT id AS sourceId, social_credit_code AS creditCode, declare_year AS declareYear
      FROM enterprise_mentoring ORDER BY id`),
    sessions: await query<Session>(`
      SELECT id AS sourceId, social_credit_code AS creditCode, enterprise_mentoring_id AS applicationId, mentoring_round AS roundNumber,
        mentoring_time AS conductedAt, issue_description AS issueDescription,
        next_step_suggestion AS nextStepSuggestion, organizer_opinion AS organizerOpinion,
        department_opinion AS departmentOpinion
      FROM enterprise_mentoring_detail_ai ORDER BY id`),
  }))
}

export function matchCultivation(source: CultivationSource, owners: Map<string, Set<number>>) {
  function resolve<T extends { creditCode: string | null }>({ creditCode, ...row }: T) {
    const identity = legacyEnterpriseUscc(creditCode)
    const matches = identity.verdict === 'ok' ? owners.get(identity.code) : undefined
    return matches?.size === 1 ? [{ ...row, enterpriseId: [...matches][0]! }] : []
  }
  const memberships = source.memberships.flatMap(resolve)
  const applications = source.applications.flatMap(resolve)
  const matched = new Set(applications.map(row => row.sourceId))
  const codes = new Map(source.applications.map(row => [row.sourceId, legacyEnterpriseUscc(row.creditCode).code]))
  const sessions = source.sessions.flatMap(({ creditCode, applicationId, ...row }) => {
    if (applicationId == null || !matched.has(applicationId)) return []
    // The application owns the round. An explicit conflicting detail code vetoes the link.
    const detail = legacyEnterpriseUscc(creditCode)
    if (detail.code && detail.code !== codes.get(applicationId)) return []
    return [{ ...row, applicationId }]
  })

  return { memberships, applications, sessions }
}
