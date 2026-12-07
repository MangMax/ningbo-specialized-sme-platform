import { snapshotRuntimeOperation } from '../../../utils/difference-snapshot'
defineRouteMeta({ openAPI: { tags: ['任务'], summary: '读取公布名单快照进度与结果摘要', security: [{ bearerAuth: [] }] } })
export default defineEventHandler(async event => {
  return snapshotRuntimeOperation(useRuntimeConfig().filesDir, { action: 'read', jobId: getRouterParam(event, 'id') })
})
