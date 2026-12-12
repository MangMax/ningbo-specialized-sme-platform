import { sql } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'

type Round = {
  roundNumber: number
  conductedAt: string | null
  issueDescription: string | null
  nextStepSuggestion: string | null
  organizerOpinion: string | null
  departmentOpinion: string | null
}

export type LatestCultivation = { declareYear: number; rounds: Round[] }

export async function readLatestCultivation(db: Pick<NodePgDatabase, 'execute'>, enterpriseIds: readonly number[]) {
  const result = new Map<number, LatestCultivation>()
  if (!enterpriseIds.length) return result

  // Select the application before joining its sessions, including applications without any rounds.
  const { rows } = await db.execute<{ enterpriseId: string; declareYear: number } & Omit<Round, 'roundNumber'> & { roundNumber: number | null }>(sql`
    SELECT DISTINCT ON (a.enterprise_id, s.round_number)
      a.enterprise_id AS "enterpriseId", a.declare_year AS "declareYear",
      s.round_number AS "roundNumber", s.conducted_at::text AS "conductedAt",
      s.issue_description AS "issueDescription", s.next_step_suggestion AS "nextStepSuggestion",
      s.organizer_opinion AS "organizerOpinion", s.department_opinion AS "departmentOpinion"
    FROM (
      SELECT DISTINCT ON (enterprise_id) enterprise_id, source_id, declare_year
      FROM cultivation_application
      WHERE enterprise_id = ANY(${sql.param(enterpriseIds)}::bigint[]) AND declare_year IS NOT NULL
      ORDER BY enterprise_id, declare_year DESC, source_id DESC
    ) a
    LEFT JOIN mentoring_session s ON s.application_id = a.source_id AND s.round_number BETWEEN 1 AND 3
    ORDER BY a.enterprise_id, s.round_number, s.conducted_at DESC NULLS LAST, s.source_id DESC`)
  for (const { enterpriseId, declareYear, roundNumber, ...fields } of rows) {
    const id = Number(enterpriseId)
    const latest = result.get(id) ?? { declareYear, rounds: [] }
    if (roundNumber != null) latest.rounds.push({ roundNumber, ...fields })
    result.set(id, latest)
  }
  return result
}
