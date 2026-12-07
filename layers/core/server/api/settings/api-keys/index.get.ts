import { defineHandler } from 'nitro/h3'
import { listAdminApiKeys } from '../../../utils/auth-api-keys'
import { requireAdminPrincipal } from '../../../utils/auth-principal'

defineRouteMeta({ openAPI: {
  tags: ['Settings'],
  summary: '列出当前管理员名下的 API Key 元数据',
  description: '仅允许浏览器管理员会话访问（API Key 返回 403）。响应仅含元数据，不含明文或哈希，Cache-Control: no-store。',
  responses: {
    200: {
      description: '当前管理员名下的 API Key 列表',
      content: { 'application/json': { schema: { type: 'object' } } },
    },
    401: { description: '未登录或会话无效' },
    403: { description: '禁止使用 API Key 访问密钥管理' },
  },
} })

export default defineHandler(async (event) => {
  const authResult = await requireAdminPrincipal(event, {
    surface: 'rest',
    requireSession: true,
    csrf: false,
  })
  if (!authResult.ok) return authResult.response

  const items = await listAdminApiKeys(authResult.principal.id)
  return new Response(JSON.stringify({ items }), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
})
