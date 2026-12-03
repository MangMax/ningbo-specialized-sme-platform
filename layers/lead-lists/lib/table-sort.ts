export const catalogFields = ['series', 'listType', 'channel', 'progress', 'acquiredOn'] as const
export const rowSortFields = ['rowNumber', 'name', 'uscc', 'district', 'note', 'linked'] as const
export const rowFields = ['rowNumber', 'name', 'source', 'uscc', 'district', 'note', 'linked'] as const
export const catalogLabels = { series: '名单', listType: '名单类型', channel: '名单来源', progress: '关联进度', acquiredOn: '获取日期' }
export const rowLabels = { rowNumber: '序号', name: '企业名称', source: '来源原件', uscc: '统一社会信用代码', district: '区县', note: '备注', linked: '企业基础库' }
export type SortRule<F extends string> = { field: F, direction: 'asc' | 'desc' }
export function parseSort<F extends string>(value: string, fields: readonly F[]): SortRule<F>[] | undefined {
  const rules: SortRule<F>[] = []
  for (const token of value.split(',')) {
    const [key, direction, ...extra] = token.split(':')
    const field = fields.find(item => item === key)
    if (!field || extra.length || (direction !== 'asc' && direction !== 'desc') || rules.some(rule => rule.field === field)) return
    rules.push({ field, direction })
  }
  return rules
}
export function encodeSort<F extends string>(rules: SortRule<F>[]) {
  return rules.map(rule => rule.field + ':' + rule.direction).join(',') || undefined
}
export function toggleSort<F extends string>(rules: SortRule<F>[], field: F): SortRule<F>[] {
  if (!rules.some(rule => rule.field === field)) return [...rules, { field, direction: 'asc' }]
  return rules.map(rule => rule.field === field ? { field, direction: rule.direction === 'asc' ? 'desc' : 'asc' } : rule)
}
