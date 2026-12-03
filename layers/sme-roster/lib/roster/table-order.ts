export const currentOrderFields = ['name', 'district', 'uscc'] as const
export const ledgerOrderFields = [...currentOrderFields, 'title', 'recognition'] as const
export const orderLabels = { name: '企业名称', district: '属地', uscc: '统一社会信用代码', title: '称号', recognition: '首次认定年份' }
export type OrderRule<Field extends string> = { field: Field; direction: 'asc' | 'desc' }

export function readOrder<Field extends string>(value: unknown, fields: readonly Field[]): OrderRule<Field>[] | undefined {
  if (typeof value !== 'string' || !value || value.length > 100) return
  const rules: OrderRule<Field>[] = []
  for (const item of value.split(',')) {
    const [key, direction, ...extra] = item.split(':')
    const field = fields.find(candidate => candidate === key)
    if (!field || (direction !== 'asc' && direction !== 'desc') || extra.length || rules.some(rule => rule.field === field)) return
    rules.push({ field, direction })
  }
  return rules
}

export function writeOrder(rules: OrderRule<string>[]) {
  return rules.map(rule => rule.field + ':' + rule.direction).join(',')
}

export function describeOrder(rules: OrderRule<keyof typeof orderLabels>[]) {
  return rules.map(rule => orderLabels[rule.field] + (rule.direction === 'asc' ? '升序' : '降序')).join('、')
}

export function toggleOrder<Field extends string>(rules: OrderRule<Field>[], field: Field): OrderRule<Field>[] {
  return rules.some(rule => rule.field === field)
    ? rules.map(rule => rule.field === field ? { field, direction: rule.direction === 'asc' ? 'desc' : 'asc' } : rule)
    : [...rules, { field, direction: 'asc' }]
}

export function currentTableOrder(sorts: unknown, preset: unknown): OrderRule<typeof currentOrderFields[number]>[] {
  return readOrder(sorts, currentOrderFields) ?? (preset === 'name_asc' || preset === 'name_desc'
    ? [{ field: 'name', direction: preset === 'name_desc' ? 'desc' : 'asc' }] : [])
}

export function ledgerTableOrder(sorts: unknown, preset: unknown): OrderRule<typeof ledgerOrderFields[number]>[] {
  return readOrder(sorts, ledgerOrderFields) ?? (preset === 'name' || preset === 'title'
    ? [{ field: preset, direction: 'asc' }] : [])
}
