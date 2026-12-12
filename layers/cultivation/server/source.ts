import { withLegacyEnterpriseSource } from '../../core/server/public'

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
