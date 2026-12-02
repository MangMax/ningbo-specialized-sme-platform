import { eq } from 'drizzle-orm'
import { usePostgresDirectoryDb } from '../../../../../../../db/postgresql/client'
import { postgresLeadListRow as row } from '../../../../../../../db/postgresql/lead-tables'
import { leadListId } from '../../../../../lib/contracts'
import { leadIdentityCounts } from '../../../../../lib/row-identity'

defineRouteMeta({ openAPI: { tags: ['线索名单'], summary: '读取本期企业身份出现次数，供重复提示',
  responses: { 200: { description: '归一化企业身份与出现次数的键值对数组' } } } })

export default defineEventHandler(async event => {
  const id = leadListId.safeParse(Number(getRouterParam(event, 'id')))
  if (!id.success) throw createError({ statusCode: 400, message: '名单版本编号有误' })
  const rows = await usePostgresDirectoryDb().select({ name: row.name, uscc: row.uscc }).from(row).where(eq(row.versionId, id.data))
  return [...leadIdentityCounts(rows)]
})
