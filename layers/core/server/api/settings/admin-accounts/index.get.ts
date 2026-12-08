import { defineHandler } from 'nitro/h3'
import { manageAdminAccounts } from '../../../utils/admin-account-management'

defineRouteMeta({ openAPI: {
  tags: ['Settings'], summary: '列出管理员账号',
  description: '仅限由运维指定且持本人有效浏览器会话的管理员。',
  security: [{ adminSession: [] }, { localAdminSession: [] }],
  responses: { 200: { description: '管理员账号列表' }, 401: { description: '会话无效' }, 403: { description: '未获账号管理资格' } },
} })

export default defineHandler(event => manageAdminAccounts(event, false))
