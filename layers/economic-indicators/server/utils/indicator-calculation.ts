import type { IndicatorValue } from '../../lib/contracts'
import { currencyScales } from '../../lib/metrics'

// Work in decimal integers until rounding the percentage to six decimal places.
type Operand = Pick<IndicatorValue, 'amount' | 'unit'>
function currency(value: Operand | undefined) {
  if (value?.amount == null || !Object.hasOwn(currencyScales, value.unit)) return null
  const [whole, fraction = ''] = value.amount.split('.')
  return { integer: BigInt(whole + fraction), exponent: currencyScales[value.unit]! - fraction.length }
}

export function percentage(numerator?: Operand, denominator?: Operand) {
  const n = currency(numerator)
  const d = currency(denominator)
  const unavailable = (unavailableReason: string) => ({ amount: null, unavailableReason })
  if (!denominator) return unavailable('缺少已采用营业收入')
  if (!d) return unavailable('营业收入缺少可换算的精确金额')
  if (!d.integer) return unavailable('营业收入为零')
  if (!numerator) return unavailable('缺少已采用研发费用')
  if (!n) return unavailable('研发费用缺少可换算的精确金额')
  const exponent = n.exponent - d.exponent + 8
  const dividend = n.integer * 10n ** BigInt(Math.max(0, exponent))
  const divisor = d.integer * 10n ** BigInt(Math.max(0, -exponent))
  const abs = (v: bigint) => v < 0n ? -v : v
  const scaled = (abs(dividend) * 2n + abs(divisor)) / (2n * abs(divisor))
  const digits = scaled.toString().padStart(7, '0')
  const sign = scaled && ((dividend < 0n) !== (divisor < 0n)) ? '-' : ''
  const amount = (sign + digits.slice(0, -6) + '.' + digits.slice(-6)).replace(/\.?0+$/, '')
  return { amount, unavailableReason: null }
}
