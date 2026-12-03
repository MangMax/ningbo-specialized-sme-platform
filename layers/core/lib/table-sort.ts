export type TableSort = { field: string; direction: 'asc' | 'desc' }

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
