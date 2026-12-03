import { currencyScales } from './metrics'

type Bounds = { amount?: string | null; lower?: string | null; upper?: string | null }

function ungroup(value: string) {
  return /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(value) ? value.replaceAll(',', '') : value
}
export function workbookAmounts(raw: string, unit: string): Bounds {
  const value = raw.trim().normalize('NFKC')
  const interval = /^(-?[\d,]+(?:\.\d+)?)\s*(?:至|~|–|—|-)\s*(-?[\d,]+(?:\.\d+)?)$/.exec(value)
  if (interval) return { lower: ungroup(interval[1]!), upper: ungroup(interval[2]!) }
  if (value.startsWith('≥')) return { lower: ungroup(value.slice(1).trim()) }
  if (value.startsWith('≤')) return { upper: ungroup(value.slice(1).trim()) }
  return { amount: ungroup(unit === '%' ? value.replace(/%$/, '') : value) }
}

function comparable(raw: string | null | undefined, unit: string) {
  if (raw == null) return null
  const [whole, fraction = ''] = raw.split('.')
  const integer = BigInt(whole + fraction)
  if (!integer) return '0'
  const digits = integer.toString()
  const coefficient = digits.replace(/0+$/, '')
  return coefficient + 'e' + ((currencyScales[unit] ?? 0) - fraction.length + digits.length - coefficient.length)
}

export function differsFromAdopted(source: Bounds & { unit: string }, current: Bounds & { unit: string }) {
  return (['amount', 'lower', 'upper'] as const).some(key =>
    comparable(source[key], source.unit) !== comparable(current[key], current.unit))
}
