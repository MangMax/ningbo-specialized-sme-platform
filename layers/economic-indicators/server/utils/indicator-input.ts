import { createError, type H3Event } from 'h3'
import { z } from 'zod'
import { sameOriginBrowserAccess } from '#core/server/utils/browser-page-access'
import { requireApiToken } from '#core/server/utils/api-guard'

const id = z.number().int().positive().safe()
const label = z.string().trim().min(1).max(500)
const decimal = /^-?\d+(\.\d+)?$/
const amount = z.string().trim().max(100).regex(decimal, '请输入十进制金额').nullish()
const scope = z.strictObject({ enterpriseId: id, metric: z.literal('revenue'), year: z.number().int().min(1000).max(9999), basis: label })
export const scopeQuery = scope.extend({ enterpriseId: z.coerce.number().pipe(id), year: z.coerce.number().pipe(scope.shape.year) })
export const paging = scopeQuery.partial().extend({ page: z.coerce.number().int().min(1).max(10000000).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) })
export const adoptionInput = z.strictObject({ valueId: id, predecessorId: id.nullable(), actor: label, reason: label })
export const valueInput = scope.extend({
  material: label, locator: label, unit: label, originalValue: z.string().max(2000).nullish(), amount, lower: amount, upper: amount,
}).refine(v => v.amount == null || (v.lower == null && v.upper == null), '精确金额与区间只能填写一种。')
  .refine(v => {
    if (v.lower == null || v.upper == null || !decimal.test(v.lower) || !decimal.test(v.upper)) return true
    const scale = Math.max(...[v.lower, v.upper].map(n => n.split('.')[1]?.length ?? 0))
    const scaled = (n: string) => {
      const [whole, fraction = ''] = n.split('.')
      return BigInt(whole + fraction.padEnd(scale, '0'))
    }
    return scaled(v.lower) <= scaled(v.upper)
  }, '区间下限不能大于上限。')

export function indicatorInput<T>(schema: z.ZodType<T>, input: unknown) {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw createError({ statusCode: 400, message: parsed.error.issues[0]?.message })
  return parsed.data
}

export function authorizeIndicatorWrite(event: H3Event) {
  if (!sameOriginBrowserAccess(event, 'x-economic-indicators-browser')) requireApiToken(event)
  if (process.env.NUXT_DB_READONLY === '1') throw createError({ statusCode: 503, message: '经济指标处于只读模式。' })
}
