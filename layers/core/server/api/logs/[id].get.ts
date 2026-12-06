import { createLoggingRoute } from '../../utils/logging-route'
defineRouteMeta({ openAPI: { tags: ['日志'], summary: '受保护脱敏日志详情', description: '管理员浏览器会话或具备 rest+logs:read 权限的 API Key；按事件 UUID 精确读取，no-store。无原始错误消息/栈。', security: [{ adminSession: [] }, { localAdminSession: [] }, { bearerAuth: [] }, { apiKeyHeader: [] }], responses: { 200: { description: '单事件白名单投影' }, 401: { description: '未认证请求拒绝' }, 403: { description: '缺少 logs:read 或传输面权限' }, 404: { description: '不存在或已保留期清理' } } } })
export default createLoggingRoute('detail')
