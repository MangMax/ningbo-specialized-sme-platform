import { getEventAuthPrincipal } from '../../../core/server/utils/auth-principal'
import { visitAccess } from '../utils/visit-access'
import { visitOptions } from '../utils/visit-orders'
import { readServices } from '../utils/service-history'
import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { usePostgresDirectoryDb } from '../../../../db/postgresql/client'
import { enterprise } from '../../../../db/postgresql/enterprise-tables'
import { canonicalEnterpriseId } from '../../../core/server/public'
import { transfer, visit } from '../utils/tables'

defineRouteMeta({ openAPI: {
  tags: ['企业服务历史'], summary: '按企业查询走访、流转、诉求、培训及服务团反馈',
  parameters: [{ in: 'query', name: 'enterpriseId', required: true, schema: { type: 'integer', minimum: 1 } }],
  responses: { 200: { description: '企业走访、历史流转、诉求、培训任务明细及服务团反馈' }, 400: { description: '企业编号无效' }, 404: { description: '企业不存在' } },
} })

export default defineEventHandler(event => {
  const principal = getEventAuthPrincipal(event)
  if (principal?.via !== 'session') throw createError({ statusCode: 403 })
  setResponseHeader(event, 'Cache-Control', 'private, no-store')
  const parsed = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int()).safeParse(getQuery(event).enterpriseId)
  if (!parsed.success) throw createError({ statusCode: 400, message: '请从企业基础库选择企业。' })
  return usePostgresDirectoryDb().transaction(async tx => {
    const id = await canonicalEnterpriseId(tx, parsed.data)
    if (!id) throw createError({ statusCode: 404, message: '未找到企业。' })
    const [owner] = await tx.select({ name: enterprise.name }).from(enterprise).where(eq(enterprise.id, id))
    const visits = await tx.select().from(visit).where(eq(visit.enterpriseId, id))
      .orderBy(desc(visit.visitDate), desc(visit.sourceId))
    const transfers = await tx.select().from(transfer).where(eq(transfer.enterpriseId, id))
      .orderBy(desc(transfer.submittedAt), desc(transfer.sourceId))
    const access = await visitAccess(principal.id).catch(error => {
      if (error.statusCode !== 503) throw error
      return null
    })
    const options = access && await visitOptions(tx, access, id)
    return {
      id, name: owner!.name, visits, transfers, ...await readServices(tx, id),
      options, canViewOrders: Boolean(access?.sending.length || access?.receiving.length), policyUnavailable: !access,
    }
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
})
