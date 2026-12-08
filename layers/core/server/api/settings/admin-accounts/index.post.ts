import { defineHandler } from 'nitro/h3'
import { manageAdminAccounts } from '../../../utils/admin-account-management'

defineRouteMeta({ openAPI: {
  tags: ['Settings'], summary: '开通、停用或恢复管理员账号',
  description: '仅限由运维指定且持本人有效浏览器会话的管理员，写请求须通过同源校验。开通提交 action=create、name、email、password。停用或恢复提交 action=disable 或 restore 及目标 id。',
  requestBody: { required: true, content: { 'application/json': { schema: { oneOf: [
    { type: 'object', additionalProperties: false, required: ['action', 'name', 'email', 'password'], properties: {
      action: { type: 'string', enum: ['create'] }, name: { type: 'string', minLength: 1, maxLength: 100 },
      email: { type: 'string', format: 'email', maxLength: 254 },
      password: { type: 'string', format: 'password', minLength: 8, maxLength: 128, writeOnly: true },
    } },
    { type: 'object', additionalProperties: false, required: ['action', 'id'], properties: {
      action: { type: 'string', enum: ['disable', 'restore'] }, id: { type: 'string', maxLength: 128 },
    } },
  ] } } } },
  security: [{ adminSession: [] }, { localAdminSession: [] }],
  responses: {
    200: { description: '停用或恢复已提交' }, 201: { description: '账号已开通' },
    400: { description: '无效输入' }, 401: { description: '会话无效' }, 403: { description: '资格或同源校验失败' },
    404: { description: '目标账号不存在' }, 409: { description: '账号状态冲突或禁止变更' },
  },
} })

export default defineHandler(event => manageAdminAccounts(event, true))
