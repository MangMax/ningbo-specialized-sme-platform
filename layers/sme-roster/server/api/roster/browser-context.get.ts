import { setHeader } from 'h3'
import { rosterWriteEnabled } from '../../utils/postgres-roster-db'

defineRouteMeta({
  openAPI: {
    tags: ['名录维护'],
    summary: '读取名录页面写入的可用状态',
    description: '管理员会话或具备 rest 与 business:read 权限的 API 密钥可查询当前部署是否允许写入名录。每次提交仍按该操作的权限校验。',
    security: [{ bearerAuth: [] }, { apiKeyHeader: [] }, { adminSession: [] }, { localAdminSession: [] }],
    responses: {
      200: { description: '返回布尔值 writeEnabled，响应使用 no-store。' },
      401: { description: '管理员会话或 API 密钥缺失、失效或已撤销' },
      403: { description: '当前凭据缺少 REST 访问或 business:read 权限' },
    },
  },
})

export default defineEventHandler((event) => {
  setHeader(event, 'cache-control', 'no-store')
  return { writeEnabled: rosterWriteEnabled() }
})
