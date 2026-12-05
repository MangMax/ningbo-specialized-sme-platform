export type TableSort<F extends string = string> = { field: F; direction: 'asc' | 'desc' }

export function encodeTableSort(rules: readonly TableSort[]) {
  return rules.map(rule => rule.field + ':' + rule.direction).join(',') || undefined
}

export function readTableSort(raw: unknown, fields: readonly string[]): TableSort[] {
  if (typeof raw !== 'string') return []
  const allowed = new Set(fields)
  const rules: TableSort[] = []
  for (const part of raw.split(',')) {
    const [field, direction, ...rest] = part.split(':')
    if (!field || rest.length || (direction !== 'asc' && direction !== 'desc') || !allowed.delete(field)) continue
    rules.push({ field, direction })
  }
  return rules
}

export function describeTableSort(raw: unknown, labels: Record<string, string>) {
  return readTableSort(raw, Object.keys(labels))
    .map(rule => labels[rule.field] + (rule.direction === 'asc' ? '升序' : '降序')).join(' → ') || '默认顺序'
}

export function toggleTableSort<F extends string>(rules: TableSort<F>[], field: F): TableSort<F>[] {
  const current = rules.find(rule => rule.field === field)
  if (current?.direction === 'desc') return rules.filter(rule => rule.field !== field)
  if (!current) return [...rules, { field, direction: 'asc' }]
  return rules.map(rule => rule.field === field ? { field, direction: 'desc' } : rule)
}

export function primaryAriaSort(rules: readonly TableSort[], field: string) {
  const primary = rules[0]
  if (primary?.field === field) return primary.direction === 'asc' ? 'ascending' : 'descending'
}
