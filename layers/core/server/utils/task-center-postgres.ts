import { and } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { createError, getQuery, getRouterParam, setHeader, setResponseStatus, type H3Event } from 'h3'
import { requestLogContext } from '../../lib/logging'
import { registerJobSpecs } from '../../../../server/utils/job-specs'
import { jobSpecs } from './job-spec-registry'
import { isJobId, JOB_STATES, type JobState } from '../../lib/job'
import { getTaskFilterKinds, getTaskKind, getTaskTabs, resolveTaskFilters } from '../../lib/task-catalog'
import type { TaskList, TaskSummary, TaskSummaryProjection } from '../../lib/task-center'
import { authorizePrincipal, getEventAuthPrincipal } from './auth-principal'
import { jobReopenerFromAdmin, type JobAdminVia } from './job-contract'
import { postgresJobHandler } from './job-runner-postgres'
import { cancelPostgresJob, getPostgresTaskCenterRow, listPostgresTaskCenter, type PostgresTaskCenterRow } from './job-store-postgres'
import { jobsEnabled, requireJobsWritable, useJobsDb } from './postgres-jobs'
import { taskSummaryBase, taskSummaryCapabilities, taskSummaryError } from './task-summary'

type TaskAccess = { canRead: boolean; canWrite: boolean; deploymentWritable: boolean; via: JobAdminVia }

async function projectSummaries(
  db: NodePgDatabase,
  rows: PostgresTaskCenterRow[],
  access: TaskAccess,
  detail = false,
): Promise<TaskSummary[]> {
  const projections = new Map<string, TaskSummaryProjection>()
  const summaryWritable = access.deploymentWritable && access.canWrite
  for (const [kind, tasks] of Map.groupBy(rows, row => row.kind)) {
    const handler = postgresJobHandler(kind)?.taskCenter
    if (!handler) continue
    const ids = tasks.map(row => row.id)
    const fields = await handler.summaries(db, ids, detail, { authorized: access.canRead, writable: summaryWritable })
    for (const id of ids) {
      const projection = fields.get(id)
      if (projection) projections.set(id, projection)
    }
  }
  return rows.map(row => {
    const base = taskSummaryBase(row)
    const fields = projections.get(row.id)
    const retry = access.via !== 'session' && postgresJobHandler(row.kind)?.requiresAdminSession
      ? { retry: false, retryItemIds: [], reason: '请从任务中心登录后重试。' }
      : fields?.capabilities
    return {
      ...fields,
      ...base,
      label: fields?.label ?? base.label,
      progress: { ...base.progress, ...fields?.progress },
      outcome: fields?.outcome ?? null,
      links: fields?.links ?? [],
      ...(detail ? { items: fields?.items ?? [] } : {}),
      error: fields?.error === undefined ? taskSummaryError(row) : fields.error,
      capabilities: taskSummaryCapabilities(
        row.state, access.canWrite, access.deploymentWritable,
        retry?.retry, retry?.retryItemIds, retry?.reason,
      ),
    }
  })
}

export async function readPostgresTaskCenterEntry(
  db: NodePgDatabase,
  id: string,
  access: TaskAccess,
) {
  return db.transaction(async tx => {
    const current = await getPostgresTaskCenterRow(tx, id)
    if (!current) return null
    return (await projectSummaries(tx, [current], access, true))[0]!
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}

function positive(raw: unknown, fallback: number, max: number) {
  return typeof raw !== 'object' && Number.isInteger(Number(raw)) && Number(raw) > 0 ? Math.min(Number(raw), max) : fallback
}

type TaskCenterAction = 'list' | 'detail' | 'cancel' | 'retry'

export async function handlePostgresTaskCenter(action: TaskCenterAction, event: H3Event) {
  setHeader(event, 'cache-control', 'no-store')
  const principal = getEventAuthPrincipal(event)
  if (!principal) throw createError({ statusCode: 401, message: '需要管理员登录或有效 API 密钥' })
  registerJobSpecs()
  const db = useJobsDb()
  const deploymentWritable = jobsEnabled()
  const canRead = authorizePrincipal(principal, { surface: 'rest', permission: 'jobs:read' }).ok
  const canWrite = authorizePrincipal(principal, { surface: 'rest', permission: 'jobs:write' }).ok
  const access = { canRead, canWrite, deploymentWritable, via: principal.via }
  if (action === 'cancel' || action === 'retry') {
    if (!canWrite) throw createError({ statusCode: 403, message: '当前凭证缺少任务写权限' })
    requireJobsWritable()
  }

  if (action === 'list') {
    if (!canRead) throw createError({ statusCode: 403, message: '当前凭证缺少任务读权限' })
    const q = getQuery(event)
    const { tab, group } = resolveTaskFilters(q.tab, q.group)
    const state = JOB_STATES.includes(q.state as JobState) ? q.state as JobState : undefined
    const page = positive(q.page, 1, 1_000_000)
    const pageSize = positive(q.pageSize, 25, 200)
    const authorized = deploymentWritable && canWrite
    const contributions = jobSpecs().flatMap(spec => spec.taskList ? [spec.taskList.options(q, authorized)] : [])
    const filter = and(...contributions.map(entry => entry.filter))
    const kinds = tab.id === 'all' ? undefined : getTaskFilterKinds(tab.id, group?.id)
    const { data, rows } = await db.transaction(async tx => {
      const data = await listPostgresTaskCenter(tx, { page, pageSize, state, kinds, filter, sort: q.sort })
      return { data, rows: await projectSummaries(tx, data.rows, access, false) }
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
    const counts: TaskList['counts'] = { ...Object.fromEntries(getTaskTabs().map(({ id }) => [id, 0])), all: 0 }
    for (const { kind, n } of data.counts) {
      const module = getTaskKind(kind)?.module
      counts.all += Number(n)
      if (module) counts[module] = (counts[module] ?? 0) + Number(n)
    }
    return {
      ...contributions.reduce((fields, entry) => ({ ...fields, ...entry.fields }), {}),
      total: data.total, rows, page, pageSize, counts, authorized,
    } satisfies TaskList
  }

  const id = getRouterParam(event, 'id')
  if (!isJobId(id)) throw createError({ statusCode: 400, message: 'Invalid task ID' })
  if (action === 'detail') {
    if (!canRead) throw createError({ statusCode: 403, message: '当前凭证缺少任务读权限' })
    const task = await readPostgresTaskCenterEntry(db, id, access)
    if (!task) throw createError({ statusCode: 404, message: '任务不存在' })
    return task
  }
  const row = await getPostgresTaskCenterRow(db, id)
  if (!row) throw createError({ statusCode: 404, message: '任务不存在' })
  if (action === 'retry') {
    const handler = postgresJobHandler(row.kind)
    if (handler?.requiresAdminSession && principal.via !== 'session') throw createError({ statusCode: 403 })
    const retry = handler?.taskCenter?.retry
    const [task] = await projectSummaries(db, [row], access)
    if (!retry || !task?.capabilities.retry) throw createError({ statusCode: 409, message: '此任务当前不支持安全重试' })
    try {
      const result = await retry(db, task, requestLogContext(event), jobReopenerFromAdmin(principal))
      setResponseStatus(event, 202)
      return result
    } catch (cause) {
      const status = (cause as { statusCode?: number }).statusCode
      throw createError(status && status < 500
        ? { statusCode: status, message: '重试未受理，原结果保留，请刷新任务状态后再试。' }
        : { statusCode: 503, message: '重试未受理，原结果保留，请稍后再试。' })
    }
  }

  const result = await cancelPostgresJob(db, id, requestLogContext(event), jobReopenerFromAdmin(principal))
  if (!result) throw createError({ statusCode: 404, message: '任务不存在' })
  if (result.cancelRequested) setResponseStatus(event, 202)
  const task = await getPostgresTaskCenterRow(db, id)
  if (!task) throw createError({ statusCode: 404, message: '任务不存在' })
  return { task: (await projectSummaries(db, [task], access))[0], cancelRequested: result.cancelRequested }
}
