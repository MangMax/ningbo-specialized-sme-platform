import type { Demand, Round, Service, ServiceSource, Training } from './service-history'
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


// MySQL MAX_EXECUTION_TIME is a statement hint unavailable in Drizzle's select
// builder. All projections use the connector's single read-only snapshot.
export function readServicesSource(kind: ServiceSource['kind'], signal: AbortSignal) {
  return withLegacyEnterpriseSource<ServiceSource>(signal, async query => {
    if (kind === 'demand') {
      const types = await query<{ id: number; name: string }>(
        'SELECT /*+ MAX_EXECUTION_TIME(25000) */ id, type_name AS name FROM demand_type_dict')
      const names = new Map(types.map(type => [String(type.id), type.name]))
      const rows = await query<Omit<Demand, 'typeIds' | 'typeNames'> & { typeIds: unknown }>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */
        CAST(id AS CHAR) AS sourceId, credit_code AS creditCode, demand_type_ids AS typeIds, remark,
        handling_status AS handlingStatus, created_at AS createdAt, updated_at AS updatedAt FROM enterprise_demand ORDER BY id`)
      const requests = rows.map(row => {
        const values = row.typeIds ?? []
        if (!Array.isArray(values) || values.some(value => !(typeof value === 'string' && /^\d+$/.test(value)) && !Number.isSafeInteger(value)))
          throw new Error('诉求类型格式无效')
        const typeIds = values.map(String)
        return { ...row, typeIds, typeNames: typeIds.map(id => names.get(id) ?? '未登记类型 #' + id) }
      })
      return { kind, requests }
    }
    if (kind === 'training') {
      const tasks = await query<Extract<ServiceSource, { kind: 'training' }>['tasks'][number]>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */
        CAST(id AS CHAR) AS sourceId, training_name AS name, training_time AS scheduledAt, training_place AS place
        FROM enterprise_special_task ORDER BY id`)
      const assignments = await query<Training>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */
        CAST(id AS CHAR) AS sourceId, credit_code AS creditCode, CAST(task_id AS CHAR) AS taskId,
        training_time AS trainingTime, state AS completionState FROM enterprise_special_training ORDER BY id`)
      return { kind, tasks, assignments }
    }
    const tasks = await query<Service>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */
      CAST(id AS CHAR) AS sourceId, credit_code AS creditCode, team_org_name AS organization,
      service_content AS content, submit_time AS submittedAt, service_status AS status FROM service_team_task ORDER BY id`)
    const rounds = await query<Round>(`SELECT /*+ MAX_EXECUTION_TIME(25000) */
      CAST(id AS CHAR) AS sourceId, credit_code AS creditCode, CAST(task_id AS CHAR) AS taskId,
      service_time AS contactedAt, team_feedback AS feedback, service_status AS status,
      department_option AS opinion FROM service_team_record ORDER BY id`)
    return { kind, tasks, rounds }
  })
}
