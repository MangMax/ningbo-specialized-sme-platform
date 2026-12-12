import { setHeader } from 'h3'
import { authorizePrincipal, getEventAuthPrincipal } from '../../utils/auth-principal'
import { jobsEnabled } from '../../utils/postgres-jobs'
import { jobSessionBlock, postgresJobHandler } from '../../utils/job-runner-postgres'
import { jobSpecs } from '../../utils/job-spec-registry'
import { registerJobSpecs } from '../../../../../server/utils/job-specs'

defineRouteMeta({
  openAPI: {
    tags: ['任务'],
    summary: '列出任务种类(能力发现)',
    description: '代理用它查「现在能提交哪些 kind、参数怎么拼」。只读，需要管理员会话或带 `jobs:read` 权限的 REST API 密钥。',
    security: [{ adminSession: [] }, { localAdminSession: [] }, { bearerAuth: [] }, { apiKeyHeader: [] }],
    responses: {
      200: {
        description: '已登记的任务种类。',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                kinds: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      kind: { type: 'string' },
                      status: { type: 'string', enum: ['ready', 'todo'], description: 'ready 表示执行器已接入。' },
                      canSubmit: { type: 'boolean', description: '当前身份和部署配置是否允许通过 POST /api/jobs 新建任务。参数、容量和运行时依赖仍需提交时校验。' },
                      submissionReason: { type: 'string', nullable: true, description: '无法提交的原因，可提交时为 null。' },
                      summary: { type: 'string' },
                      paramsHint: { type: 'string', nullable: true },
                      note: { type: 'string', nullable: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
      401: { description: '需要管理员登录或有效 API 密钥。' },
      403: { description: '缺少 jobs:read 权限。' },
    },
  },
})

export default defineEventHandler((event) => {
  setHeader(event, 'cache-control', 'no-store')
  registerJobSpecs()
  const principal = getEventAuthPrincipal(event)
  if (!principal) throw createError({ statusCode: 401, message: '需要管理员登录或有效 API 密钥' })
  const writable = jobsEnabled()
  const canWrite = authorizePrincipal(principal, { surface: 'rest', permission: 'jobs:write' }).ok
  return {
    kinds: jobSpecs().map((spec) => {
      const handler = postgresJobHandler(spec.kind)
      const note = !handler && spec.status === 'ready' ? '尚未接入 PostgreSQL' : spec.note ?? null
      const submissionReason = !handler ? note ?? '任务执行器尚未接入。'
        : !writable ? '当前任务中心只读'
        : !canWrite ? '缺少 jobs:write 权限。'
        : jobSessionBlock(handler, principal.via) ?? handler.submissionBlock?.()?.message ?? null
      return {
        kind: spec.kind,
        status: handler ? 'ready' : 'todo',
        canSubmit: submissionReason === null,
        submissionReason,
        summary: spec.summary,
        paramsHint: spec.paramsHint ?? null,
        note,
      }
    }),
  }
})
