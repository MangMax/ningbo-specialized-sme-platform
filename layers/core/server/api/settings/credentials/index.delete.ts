import { credentialsHandler } from '../../../utils/credentials-route'

defineRouteMeta({ openAPI: {
  tags: ['Settings'],
  summary: '显式清除页面凭据覆盖值，恢复部署回退',
  description: '仅允许同源管理员浏览器会话访问（API 密钥拒绝）。响应 Cache-Control: no-store。', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['key'], properties: { key: { type: 'string' } }, additionalProperties: false } } } },
  responses: {
    200: {
      description: '凭据遮罩状态，不含原值',
      content: { 'application/json': { schema: { type: 'object' } } },
    },
    400: { description: '输入无效' },
    503: { description: '外置配置存储不可用' },
  },
} })
export default credentialsHandler
