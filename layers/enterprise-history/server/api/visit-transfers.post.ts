import { appLog, requestLogContext } from '../../../core/lib/logging'
import { assertBodySize, type H3Event } from 'nitro/h3'
import { usePostgresDirectoryDb } from '../../../../db/postgresql/client'
import { getEventAuthPrincipal } from '../../../core/server/utils/auth-principal'
import { flowCommand } from '../../lib/visit-flow'
import { visitAccess } from '../utils/visit-access'
import { writeOrder } from '../utils/visit-orders'

defineRouteMeta({ openAPI: {
  tags: ['走访流转'], summary: '发起走访流转或按版本退回、补正、审核、取消本人单据',
  requestBody: { required: true, content: { 'application/json': { schema: {
    type: 'object', required: ['action', 'note'], additionalProperties: false,
    properties: {
      action: { type: 'string', enum: ['submit', 'return', 'resubmit', 'approve', 'cancel'] },
      note: { type: 'string', minLength: 1, maxLength: 2000 },
      batchId: { type: 'string', format: 'uuid' }, visitId: { type: 'integer' }, enterpriseId: { type: 'integer' },
      receivers: { type: 'array', items: { type: 'string' } }, items: { type: 'array', items: { type: 'string' } },
      id: { type: 'string', format: 'uuid' }, version: { type: 'integer' },
    },
  } } } },
  responses: { 200: { description: '已提交的流转单号' }, 400: { description: '参数无效' },
    403: { description: '未授权或已停写' }, 409: { description: '单据或走访状态已变化' } },
} })

async function submit(event: H3Event) {
  const principal = getEventAuthPrincipal(event)
  if (principal?.via !== 'session') throw createError({ statusCode: 403 })
  const access = await visitAccess(principal.id)
  if (!access.writable || !(access.sending.length || access.receiving.length)) throw createError({ statusCode: 403 })
  await assertBodySize(event, 32768)
  const parsed = flowCommand.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, message: '请核对流转事项、接收人和说明。' })
  if (parsed.data.action === 'submit' && !access.sending.length) throw createError({ statusCode: 403 })
  return writeOrder(usePostgresDirectoryDb(), principal.id, parsed.data)
}

export default defineEventHandler(async event => {
  try {
    return await submit(event)
  } catch (error) {
    const { statusCode, data } = error as { statusCode?: number; data?: { code?: string } }
    if (statusCode === 403 || statusCode === 409) {
      const errorCode = data?.code === 'visit_transfer_handed_over' ? data.code
        : statusCode === 403 ? 'visit_transfer_forbidden' : 'visit_transfer_conflict'
      appLog({
        module: 'enterprise-history', source: 'auth', operation: 'visit_transfer.write',
        level: 'warn', outcome: 'denied', statusCode, errorCode,
      }, requestLogContext(event))
    }
    throw error
  }
})
