import { taskCenter } from '../../../../../../server/task-center'
defineRouteMeta({ openAPI: { tags: ['任务'], summary: '请求取消任务（返回安全摘要）', description: '需要管理员会话或带 `jobs:write` 权限的 REST API 密钥；浏览器会话写入须满足同源 CSRF 校验。', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: '排队任务已取消或任务已结束' }, 202: { description: '仅请求取消，后续查询真实终态' }, 401: { description: '需要管理员登录或有效 API 密钥' }, 400: { description: '非法ID' }, 404: { description: '任务不存在' } } } })
export default taskCenter.createRoute('cancel')
