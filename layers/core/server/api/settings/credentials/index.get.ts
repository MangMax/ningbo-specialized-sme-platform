import { credentialsHandler } from '../../../utils/credentials-route'

defineRouteMeta({ openAPI: {
  tags: ['Settings'],
  summary: '读取配置状态，仅返回遮罩',
  description: '仅允许管理员浏览器会话访问（API 密钥拒绝）。响应 Cache-Control: no-store。',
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
