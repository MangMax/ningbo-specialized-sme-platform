import { readTableSort } from '#core/lib/table-sort'
import { z } from 'zod'
import { sortFields, type PanoramaSort } from '../../lib/panorama'
import { scopeQuery } from './indicator-input'

const sort = z.string().max(300).transform((text, ctx) => {
  const rules = readTableSort(text, sortFields)
  if (rules.length !== text.split(',').length) {
    ctx.addIssue({ code: 'custom', message: '排序字段或方向无效。' })
    return z.NEVER
  }
  return rules as PanoramaSort[]
})
export const panoramaInput = scopeQuery.pick({ year: true, basis: true }).extend({
  district: z.string().trim().min(1).max(100).optional(), title: z.enum(['little_giant','specialized_sme','innovative_sme']).optional(),
  revenueMin: z.string().max(100).regex(/^-?\d+(\.\d+)?$/).optional(), sort: sort.optional(),
})
