import { defineHandler, getRouterParam } from 'nitro/h3'
import { revokeAdminApiKey } from '../../../utils/auth-api-keys'
import { requireAdminPrincipal } from '../../../utils/auth-principal'

defineRouteMeta({ openAPI: {
  tags: ['Settings'],
  summary: '立即撤销当前管理员名下的指定 API Key',
  description: '仅允许浏览器管理员会话且通过同源 CSRF 校验，按归属管理员隔离（非本人密钥返回 404）。',
  responses: {
    200: {
      description: '撤销成功',
      content: { 'application/json': { schema: { type: 'object' } } },
    },
    401: { description: '未登录或会话无效' },
    403: { description: '跨站请求或使用 API Key 访问' },
    404: { description: '密钥不存在或不属于当前管理员' },
  },
} })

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

  const keyId = getRouterParam(event, 'id')?.trim() ?? ''
  if (!keyId) {
    return json(400, { error: { code: 'invalid_id', message: 'API key id is required' } })
  }

  const revoked = await revokeAdminApiKey({
    keyId,
    ownerUserId: authResult.principal.id,
  })
  if (!revoked) {
    return json(404, { error: { code: 'not_found', message: 'API key not found' } })
  }

  return json(200, { ok: true, id: keyId })
})
