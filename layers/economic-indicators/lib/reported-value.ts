import { z } from 'zod'
import { metrics, unitsFor } from './metrics'

export const label = z.string().trim().min(1).max(500)
const decimal = /^-?\d+(\.\d+)?$/
const amount = z.string().trim().max(100).regex(decimal, '请输入十进制金额').nullish()
const valueFields = { locator: label, unit: label, originalValue: z.string().max(2000).nullish(), amount, lower: amount, upper: amount }
export const numericFields = z.strictObject(valueFields)
  .refine(v => v.amount == null || (v.lower == null && v.upper == null),
    { message: '精确值与区间只能填写一种。', path: ['amount'] })
  .refine(v => {
    if (v.lower == null || v.upper == null || !decimal.test(v.lower) || !decimal.test(v.upper)) return true
    const scale = Math.max(...[v.lower, v.upper].map(n => n.split('.')[1]?.length ?? 0))
    const scaled = (n: string) => {
      const [whole, fraction = ''] = n.split('.')
      return BigInt(whole + fraction.padEnd(scale, '0'))
    }
    return scaled(v.lower) <= scaled(v.upper)
  }, { message: '区间下限不能大于上限。', path: ['lower'] })
export const reported = numericFields.safeExtend({ metric: z.enum(metrics) })
  .refine(v => unitsFor(v.metric).includes(v.unit), { message: '单位与指标不符。', path: ['unit'] })
  .refine(v => v.metric !== 'rdStaff' || v.amount == null || /^\d+$/.test(v.amount),
    { message: '研发人员数须为非负整数。', path: ['amount'] })
  .refine(v => v.metric === 'revenue' || (v.lower == null && v.upper == null), '此指标只接受精确值。')
  .refine(v => v.metric === 'revenue' || v.amount != null, { message: '请填写精确值。', path: ['amount'] })
