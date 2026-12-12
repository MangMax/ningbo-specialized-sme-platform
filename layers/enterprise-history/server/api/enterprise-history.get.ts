import { desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { usePostgresDirectoryDb } from '../../../../db/postgresql/client'
import { enterprise } from '../../../../db/postgresql/enterprise-tables'
import { canonicalEnterpriseId } from '../../../core/server/public'
import { transfer, visit } from '../utils/tables'

defineRouteMeta({ openAPI: {
  tags: ['走访与转办'], summary: '按企业查询旧系统走访记录及独立转办单',
  parameters: [{ in: 'query', name: 'enterpriseId', required: true, schema: { type: 'integer', minimum: 1 } }],
  responses: { 200: { description: '走访、转办及关联状态' }, 400: { description: '企业编号无效' }, 404: { description: '企业不存在' } },
} })

export default defineEventHandler(event => {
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
    return { name: owner!.name, visits, transfers }
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
})
