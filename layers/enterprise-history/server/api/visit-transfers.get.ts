import { usePostgresDirectoryDb } from '../../../../db/postgresql/client'
import { getEventAuthPrincipal } from '../../../core/server/utils/auth-principal'
import { visitAccess } from '../utils/visit-access'
import { readOrders } from '../utils/visit-orders'

defineRouteMeta({ openAPI: {
  tags: ['走访流转'], summary: '按本人岗位和区县查看参与的流转单及其操作记录',
  responses: { 200: { description: '本人的流转单、历史与可用操作' }, 403: { description: '未授权' } },
} })

export default defineEventHandler(async event => {
  const principal = getEventAuthPrincipal(event)
  if (principal?.via !== 'session') throw createError({ statusCode: 403 })
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  const access = await visitAccess(principal.id)
  return usePostgresDirectoryDb().transaction(tx => readOrders(tx, access),
    { isolationLevel: 'repeatable read', accessMode: 'read only' })
})
