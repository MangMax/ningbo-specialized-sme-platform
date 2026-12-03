import { z } from 'zod'
import { usePostgresDirectoryDb } from '../../../../../db/postgresql/client'
import { panoramaInput } from '../../utils/panorama-input'
import { indicatorInput } from '../../utils/indicator-input'
import { readPanoramaInSnapshot } from '../../utils/panorama-query'

defineRouteMeta({ openAPI: { tags: ['经济指标'], summary: '跨企业资料、当前有效资格及指定年度口径的采用指标查询',
  parameters: [
    { in: 'query', name: 'year', required: true, schema: { type: 'integer' } },
    { in: 'query', name: 'basis', required: true, schema: { type: 'string' } },
    { in: 'query', name: 'district', schema: { type: 'string' } },
    { in: 'query', name: 'title', schema: { type: 'string', enum: ['little_giant','specialized_sme','innovative_sme'] } },
    { in: 'query', name: 'revenueMin', description: '营业收入下限（万元，含）', schema: { type: 'string' } },
    { in: 'query', name: 'sort', description: '按优先级逗号分隔 field:asc 或 field:desc。区间先取下限，只有上限时取上限。', schema: { type: 'string' } },
    { in: 'query', name: 'page', schema: { type: 'integer', minimum: 1 } },
    { in: 'query', name: 'limit', schema: { type: 'integer', maximum: 100 } },
  ], responses: { 200: { description: '整段命中数、横跨门槛无法确定数、判断时点和当页逐企采用值。' } } } })
const params = panoramaInput.extend({
  page: z.coerce.number().int().min(1).max(10000000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25),
})
export default defineEventHandler(event => {
  const { page, limit, sort, ...conditions } = indicatorInput(params, getQuery(event))
  return usePostgresDirectoryDb().transaction(tx => readPanoramaInSnapshot(tx, { ...conditions, sorts: sort ?? [] }, Date.now(), { page, limit }),
    { isolationLevel: 'repeatable read', accessMode: 'read only' })
})
