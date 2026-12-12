import { withLegacyEnterpriseSource } from '../../../core/server/public'
import type { SourceTransfer, SourceVisit } from './register-history'

export function readHistory(signal: AbortSignal) {
  return withLegacyEnterpriseSource(signal, async query => {
    const visits = await query<SourceVisit>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */
      CAST(id AS CHAR) AS sourceId, credit_code AS creditCode, declare_year AS declareYear,
      visit_date AS visitDate, visit_type AS visitType, save_status AS saveStatus,
      enterprise_appeal_record AS enterpriseAppealRecord, appeal_resolution_suggestion AS appealResolutionSuggestion
      FROM enterprise_visit ORDER BY id`)
    const transfers = await query<SourceTransfer>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */
      CAST(id AS CHAR) AS sourceId, credit_code AS creditCode, transfer_no AS transferNo,
      CAST(visit_id AS CHAR) AS sourceVisitId, review_status AS reviewStatus, transfer_note AS transferNote,
      review_comment AS reviewComment, submitted_at AS submittedAt, reviewed_at AS reviewedAt
      FROM visit_transfer ORDER BY id`)
    return { visits, transfers }
  })
}
