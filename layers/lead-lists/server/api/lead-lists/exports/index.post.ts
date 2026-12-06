import { requestLogContext } from '#core/lib/logging'
import { getEventAuthPrincipal } from '#core/server/utils/auth-principal'
import { requireJobsWritable } from '#core/server/utils/postgres-jobs'
import { jobInitiatorFromAdmin, startJobs } from '#core/server/public'
import { LEAD_LIST_EXPORT, leadListExportInput } from '../../../../lib/export-contract'

defineRouteMeta({ openAPI: {
  tags: ['线索名单'], summary: '提交名单版本导出任务', security: [{ bearerAuth: [] }],
  requestBody: { required: true, content: { 'application/json': { schema: {
    type: 'object', required: ['versionId', 'clientRequestId'],
    properties: { versionId: { type: 'integer' }, clientRequestId: { type: 'string', format: 'uuid' } },
  } } } },
  responses: { 202: { description: '已受理，按任务编号查看进度' } },
} })

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'no-store')
  const principal = getEventAuthPrincipal(event)
  if (!principal) throw createError({ statusCode: 401, message: '需要管理员登录或有效 API 密钥' })
  requireJobsWritable()
  const parsed = leadListExportInput.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, message: '请提交版本编号和请求 UUID' })
  const input = {
    kind: LEAD_LIST_EXPORT,
    params: parsed.data,
    initiator: jobInitiatorFromAdmin(principal),
    filesDir: useRuntimeConfig().filesDir,
    logContext: requestLogContext(event),
  }
  const runtime = startJobs(input.filesDir)
  if (!runtime) throw createError({ statusCode: 503, message: '需要启用 PostgreSQL 任务中心' })
  const task = await runtime.runner.submit(input)
  setResponseStatus(event, 202)
  setHeader(event, 'location', `/api/jobs/${task.id}`)
  return { jobId: task.id }
})
