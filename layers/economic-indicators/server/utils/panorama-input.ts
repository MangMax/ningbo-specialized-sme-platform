import { readTableSort } from '#core/lib/table-sort'
import { z } from 'zod'
import { panoramaFilterSchema } from '../../lib/panorama-filter-schema'
import { sortFields, type PanoramaSort } from '../../lib/panorama'
import { scopeQuery } from './indicator-input'

const sort = z.string().max(1000).transform((text, ctx) => {
  const rules = readTableSort(text, sortFields)
  if (rules.length !== text.split(',').length) {
    ctx.addIssue({ code: 'custom', message: '排序字段或方向无效。' })
    return z.NEVER
  }
  return rules as PanoramaSort[]
})
export const panoramaInput = scopeQuery.pick({ year: true, basis: true }).extend({
  filter: z.string().max(16000).transform((raw, ctx) => {
    try { return JSON.parse(raw) as unknown } catch { ctx.addIssue({ code: 'custom', message: '筛选条件格式无效。' }); return z.NEVER }
  }).pipe(panoramaFilterSchema).optional(),
  district: z.string().trim().min(1).max(100).optional(),
  revenueMin: z.string().max(100).regex(/^-?\d+(\.\d+)?$/).optional(), sort: sort.optional(),
})
