import { setHeader } from 'h3'
import { requestLogContext } from '../../../../../core/lib/logging'
import { snapshotRuntimeOperation } from '../../../utils/difference-snapshot'
import { authorizePrincipal, requireRestAdminPrincipal } from '../../../../../core/server/utils/auth-principal'

defineRouteMeta({ openAPI: { tags: ['任务'], summary: '创建或重试公布企业业务采集', description: 'action=create/clientRequestId 或 retry/jobId。先校验数据库备份再写任务；新任务对选定 enterpriseIds（可选1..200项，不传为全部）公布企业逐企业新查三个接口；同一 clientRequestId 幂等返回原任务，retry 仅续用本任务成功页；缺失身份、失败与部分分页保持未完成。read/jobId 读取完整摘要。', security: [{ bearerAuth: [] }] } })

export default defineEventHandler(async event => {
  const auth = await requireRestAdminPrincipal(event, { csrf: true })
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await readBody(event)
  } catch {
    setResponseStatus(event, 400)
    return { error: { code: 'invalid_request', message: 'Malformed JSON request body' } }
  }
  const action = body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>).action
    : undefined
  const branch = authorizePrincipal(auth.principal, {
    surface: 'rest',
    permission: action === 'read' ? 'jobs:read' : 'jobs:write',
  })
  if (!branch.ok) {
    setResponseStatus(event, branch.status)
    setHeader(event, 'cache-control', 'no-store')
    return { error: { code: branch.code, message: branch.message } }
  }

  const row = await snapshotRuntimeOperation(useRuntimeConfig().filesDir, body, auth.principal, requestLogContext(event))
  setHeader(event, 'cache-control', 'no-store')
  setResponseStatus(event, action === 'read' ? 200 : 202)
  return row
})
