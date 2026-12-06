import routes from '#current-export-routes'
import { jobsEnabled } from '../../../../../../core/server/utils/postgres-jobs'
import { getJobSpec } from '../../../../../../core/server/utils/job-spec-registry'
import { registerJobSpecs } from '../../../../../../../server/utils/job-specs'
import { postgresExportDirectory } from '../../../../utils/current-export-artifact'
defineRouteMeta({ openAPI: {
  tags: ['当前名录导出'], summary: '发现已部署当前名录导出入口',
  description: '需要管理员会话或带 `jobs:read` 权限的 REST API 密钥；只读的轻量路由能力，不含任务、凭据或业务数据。与生产OpenAPI开关无关。',
  security: [{ adminSession: [] }, { localAdminSession: [] }, { bearerAuth: [] }, { apiKeyHeader: [] }],
  responses: {
    200: { description: '本构建实际已注册专用POST入口及任务kind就绪状态。' },
    401: { description: '需要管理员登录或有效 API 密钥。' },
    403: { description: '缺少 jobs:read 权限。' },
  },
} })
export default defineEventHandler(event => {
  setHeader(event, 'cache-control', 'no-store')
  registerJobSpecs()
  const spec = getJobSpec('current-roster-export')
  const ready = spec?.status === 'ready' && jobsEnabled() && Boolean(spec.postgres) && Boolean(postgresExportDirectory())
  return { exports: routes.map(route => ({ ...route, ready })) }
})
