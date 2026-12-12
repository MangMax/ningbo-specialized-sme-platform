import { getEventAuthPrincipal } from '../../utils/auth-principal'
import { jobInitiatorFromAdmin } from '../../utils/job-contract'
import { postgresJobHandler } from '../../utils/job-runner-postgres'
import { requireJobsWritable, submitWritableJob } from '../../utils/postgres-jobs'
import { requestLogContext } from '../../../lib/logging'
import { normalizeJobParams } from '#core/lib/job'
import { getJobSpec, jobSpecs } from '../../utils/job-spec-registry'
import { registerJobSpecs } from '../../../../../server/utils/job-specs'

defineRouteMeta({
  openAPI: {
    tags: ['任务'],
    summary: '提交异步任务',
    description:
      '受理后返回 202 与 jobId。用 `GET /api/jobs/{id}` 读取进度与结果，可订阅 `GET /api/task-center/events` 的变更通知。需要管理员会话或带 `jobs:write` 权限的 REST API 密钥。旧源拉取仅允许管理员会话。提交前可通过 `GET /api/jobs/kinds` 查询 canSubmit 和 submissionReason。',
    // 引用下面 `$global` 里声明的安全方案 —— 不写这一行,`components.securitySchemes`
    // 就是个没人引用的摆设(spec 里声明了却谁也没用)。
    security: [{ bearerAuth: [] }],
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['kind'],
            properties: {
              kind: {
                type: 'string',
                description: '任务种类。请通过 GET /api/jobs/kinds 发现当前已登记的种类、接入状态及参数提示。',
              },
              params: {
                type: 'object',
              },
            },
          },
        },
      },
    },
    responses: {
      202: {
        description: '已受理。Location 指向任务状态和结果。',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                jobId: { type: 'string', description: 'ULID' },
                kind: { type: 'string' },
                state: { type: 'string', enum: ['queued','running','done','failed','cancelled'] },
              },
            },
          },
        },
      },
      400: { description: '请求体不是对象 / 缺 kind / 未知 kind / params 不合法。' },
      401: { description: '管理员身份缺失或无效。' },
      403: { description: '任务中心只读、缺少写权限或该任务要求管理员会话。' },
      409: { description: '未配置受控旧源或请求标识冲突。' },
      429: { description: '任务排队容量已满。' },
      501: { description: 'kind 已登记但尚未接入(消息里写明接在哪张票上)。' },
    },
    // `$global` 是 Nitro 的全局段(见 nitro 的 openapi 路由):在这里声明一次安全方案,
    // 全 spec 的 `security: [{ bearerAuth: [] }]` 就都有定义了。
    $global: {
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            description: '以 Authorization: Bearer 发送管理员签发的 REST API 密钥。可执行的操作取决于密钥权限。',
          },
          apiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-API-Key', description: '以请求头发送 REST API 密钥。' },
          adminSession: { type: 'apiKey', in: 'cookie', name: '__Secure-better-auth.session_token', description: '生产或 HTTPS 环境的管理员会话 Cookie。' },
          localAdminSession: { type: 'apiKey', in: 'cookie', name: 'better-auth.session_token', description: '本地 HTTP 开发环境的管理员会话 Cookie。' },
        },
      },
    },
  },
})

export default defineEventHandler(async (event) => {
  setHeader(event, 'cache-control', 'no-store')
  const principal = getEventAuthPrincipal(event)
  if (!principal) throw createError({ statusCode: 401, message: '需要管理员登录或有效 API 密钥' })
  registerJobSpecs()

  const body = await readBody(event).catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw createError({ statusCode: 400, message: '请求体必须是 JSON 对象' })
  }
  const raw = body as Record<string, unknown>

  const kind = typeof raw.kind === 'string' ? raw.kind.trim() : ''
  if (!kind) throw createError({ statusCode: 400, message: '缺少 kind 字段' })

  const spec = getJobSpec(kind)
  if (!spec) {
    const known = jobSpecs()
      .map((s) => `${s.kind}(${s.status === 'ready' ? '已接入' : '尚未接入'})`)
      .join('、')
    throw createError({
      statusCode: 400,
      message: `未知的任务种类:${kind}。已登记:${known || '(无)'}`,
    })
  }
  requireJobsWritable()
  const handler = postgresJobHandler(kind)
  if (!handler) {
    // **501 而不是 400**:名字是对的,只是活还没接。这个区分对代理很要紧 ——
    // 400 会让它去改名字,501 才让它知道「这条路现在走不通」。
    throw createError({
      statusCode: 501,
      message: `任务种类尚未接入:${kind}。${spec.note ?? ''}`.trim(),
    })
  }

  const params = normalizeJobParams(raw.params)
  if (!params.ok) throw createError({ statusCode: 400, message: params.message })

  if (
    (typeof raw.clientRequestId === 'string' && raw.clientRequestId.trim().startsWith('schedule:'))
    || (typeof params.params.clientRequestId === 'string' && params.params.clientRequestId.trim().startsWith('schedule:'))
  ) {
    throw createError({ statusCode: 400, message: 'clientRequestId 不能以 schedule: 开头' })
  }

  const parsed = (handler.parse ?? spec.parse)(params.params)
  if (!parsed.ok) throw createError({ statusCode: 400, message: parsed.message })

  const input = {
    kind,
    initiator: jobInitiatorFromAdmin(principal),
    logContext: requestLogContext(event),
    params: parsed.params,
  }
  const row = await submitWritableJob(useRuntimeConfig().filesDir, input)

  setResponseStatus(event, 202)
  setHeader(event, 'location', `/api/jobs/${row.id}`)
  return {
    jobId: row.id,
    kind: row.kind,
    state: row.state,
    progress: row.progress,
    createdAt: row.createdAt,
  }
})
