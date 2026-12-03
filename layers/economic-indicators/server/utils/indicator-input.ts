import { readTableSort } from '#core/lib/table-sort'
import { indicatorColumns } from '../../lib/adopted-list'
import { label, numericFields, reported } from '../../lib/reported-value'
import { metrics } from '../../lib/metrics'
import { createError, type H3Event } from 'h3'
import { z } from 'zod'
import { sameOriginBrowserAccess } from '#core/server/utils/browser-page-access'
import { requireApiToken } from '#core/server/utils/api-guard'

const id = z.number().int().positive().safe()
const scope = z.strictObject({ enterpriseId: id, metric: z.enum(metrics), year: z.number().int().min(1000).max(9999), basis: label })
export const scopeQuery = scope.extend({ enterpriseId: z.coerce.number().pipe(id), year: z.coerce.number().pipe(scope.shape.year) })
const decimalBound = z.string().trim().max(100).regex(/^-?\d+(\.\d+)?$/).optional()
export const paging = scopeQuery.partial().extend({
  name: label.optional(), kind: z.enum(['exact', 'interval', 'missing', 'unavailable']).optional(),
  min: decimalBound, max: decimalBound, sort: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).max(10000000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25),
}).refine(q => q.metric || (q.min === undefined && q.max === undefined), '按数值筛选须先选择指标。')
  .refine(q => q.metric || !readTableSort(q.sort, indicatorColumns).some(r => r.field === 'amount'), '按采用值排序须先选择指标。')
export const adoptionInput = z.strictObject({ valueId: id, predecessorId: id.nullable(), actor: label, reason: label })
export const valueInput = numericFields.safeExtend({ ...scope.shape, metric: z.literal('revenue'), material: label })
const calculated = z.strictObject({ metric: z.literal('rdRatio'), calculate: z.literal(true) })
export const materialInput = scope.omit({ metric: true }).extend({
  material: label,
  values: z.array(z.union([reported, calculated])).min(1).max(metrics.length)
    .refine(rows => new Set(rows.map(row => row.metric)).size === rows.length, '同份材料每项指标仅可提交一次。'),
})

export function indicatorInput<T>(schema: z.ZodType<T>, input: unknown) {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message })
  return parsed.data
}

export function authorizeIndicatorWrite(event: H3Event) {
  if (!sameOriginBrowserAccess(event, 'x-economic-indicators-browser')) requireApiToken(event)
  if (process.env.NUXT_DB_READONLY === '1') throw createError({ statusCode: 503, message: '经济指标处于只读模式。' })
}
