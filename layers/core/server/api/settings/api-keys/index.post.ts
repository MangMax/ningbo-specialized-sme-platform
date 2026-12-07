import { defineHandler } from 'nitro/h3'
import {
  createAdminApiKey,
  parseCreateApiKeyInput,
  type ApiKeyCreatorAuthLike,
} from '../../../utils/auth-api-keys'
import { requireAdminPrincipal } from '../../../utils/auth-principal'

defineRouteMeta({ openAPI: {
  tags: ['Settings'],
  summary: '按受控预设为当前管理员签发 API Key',
  description: '仅允许浏览器管理员会话且通过同源 CSRF 校验。按服务端预设映射权限，拒绝客户端自定义 permissions；明文仅在创建响应中返回一次。',
  responses: {
    201: {
      description: '新签发的 API Key（含一次性明文 key）',
      content: { 'application/json': { schema: { type: 'object' } } },
    },
    400: { description: '请求体或预设参数无效' },
    401: { description: '未登录或会话无效' },
    403: { description: '跨站请求或使用 API Key 访问' },
  },
} })

const MAX_BODY_BYTES = 8 * 1024

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

export default defineHandler(async (event) => {
  const authResult = await requireAdminPrincipal(event, {
    surface: 'rest',
    requireSession: true,
    csrf: true,
  })
  if (!authResult.ok) return authResult.response

  const rawText = await event.req.text()
  if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
    return json(413, { error: { code: 'payload_too_large', message: 'Payload too large' } })
  }
  let parsedBody: unknown
  try {
    parsedBody = rawText ? JSON.parse(rawText) : null
  } catch {
    return json(400, { error: { code: 'invalid_json', message: 'Invalid JSON body' } })
  }

  const parsed = parseCreateApiKeyInput(parsedBody)
  if (!parsed.ok) {
    return json(400, { error: { code: 'invalid_input', message: parsed.message } })
  }

  const auth = await ensureServerAuth(event) as unknown as ApiKeyCreatorAuthLike
  const created = await createAdminApiKey(auth, {
    userId: authResult.principal.id,
    name: parsed.name,
    preset: parsed.preset,
    expiresInSeconds: parsed.expiresInSeconds,
  })
  return json(201, created)
})
