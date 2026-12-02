import { usePostgresDirectoryDb } from '../../../../../../../db/postgresql/client'
import { detailQuery, leadListId } from '../../../../../lib/contracts'
import { readPostgresLeadVersion } from '../../../../utils/postgres-version-reads'

defineRouteMeta({ openAPI: { tags: ['线索名单'], summary: '查看名单版本、原件及分页行', parameters: [
  { in: 'query', name: 'sourceId', schema: { type: 'integer' } },
  { in: 'query', name: 'linked', schema: { type: 'string', enum: ['all', 'linked', 'unlinked'] } },
  { in: 'query', name: 'page', schema: { type: 'integer', default: 1 } },
  { in: 'query', name: 'pageSize', schema: { type: 'integer', minimum: 1, maximum: 200, default: 25 } },
], responses: { 200: { description: '版本及按原件、行号排序的筛选结果', content: { 'application/json': { schema: {
  allOf: [
    { $ref: '#/paths/~1api~1lead-lists~1versions/get/responses/200/content/application~1json/schema/properties/versions/items' },
    { type: 'object', properties: { total: { type: 'integer' }, page: { type: 'integer' }, pageSize: { type: 'integer' },
      rows: { type: 'array', items: { type: 'object', properties: {
        id: { type: 'integer' }, sourceId: { type: 'integer' }, rowNumber: { type: 'integer' }, name: { type: 'string' },
        uscc: { type: ['string', 'null'] }, district: { type: ['string', 'null'] }, note: { type: ['string', 'null'] }, enterpriseId: { type: ['integer', 'null'] },
      } } },
    } },
  ],
} } } } } } })

export default defineEventHandler(event => {
  const id = leadListId.safeParse(Number(getRouterParam(event, 'id')))
  if (!id.success) throw createError({ statusCode: 400, message: '名单版本编号有误' })
  const query = detailQuery.safeParse(getQuery(event))
  if (!query.success) throw createError({ statusCode: 400, message: '分页或筛选条件有误' })
  return readPostgresLeadVersion(usePostgresDirectoryDb(), id.data, query.data)
})
