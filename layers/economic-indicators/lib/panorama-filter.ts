import { parseExpression } from './panorama-expression'

export const operatorLabels = {
  contains: '包含', eq: '等于', gt: '大于', lt: '小于', gte: '大于等于', lte: '小于等于', between: '介于',
  empty: '为空', present: '有值',
} as const
export type FilterOperator = keyof typeof operatorLabels
export interface PanoramaRule { field: string; op: FilterOperator; value: string; end?: string }
export interface PanoramaFilter { mode: 'all' | 'any'; rules: PanoramaFilterNode[] }

export type PanoramaFilterNode = PanoramaFilter | PanoramaRule
export const filterRuleLimit = 24
export const filterDepthLimit = 24

export function ruleCount(node: PanoramaFilterNode): number {
  return 'rules' in node ? node.rules.reduce((count, child) => count + ruleCount(child), 0) : 1
}

export function operators(field: string): FilterOperator[] {
  return field.includes('@') ? ['eq', 'gt', 'gte', 'lt', 'lte', 'between', 'empty', 'present'] : ['contains', 'eq', 'empty', 'present']
}
export function validRule(rule: PanoramaRule) {
  if (rule.field === 'expression') {
    try { parseExpression(rule.value); return rule.op === 'eq' && rule.end === undefined }
    catch { return false }
  }
  if (rule.value.length > 200) return false
  if (!operators(rule.field).includes(rule.op)) return false
  if (rule.op === 'empty' || rule.op === 'present') return true
  if (!rule.field.includes('@')) return !!rule.value.trim()
  const decimal = /^-?\d+(\.\d+)?$/
  return decimal.test(rule.value) && (rule.op !== 'between' ||
    (decimal.test(rule.end ?? '') && Number(rule.value) <= Number(rule.end)))
}
export function filterUnit(field: string) {
  if (!field.includes('@')) return ''
  if (field.startsWith('rdStaff@')) return '人'
  if (field.startsWith('rdRatio@')) return '%'
  return '万元'
}
