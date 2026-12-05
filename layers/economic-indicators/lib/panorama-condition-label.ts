import { displayPanoramaExpression } from './panorama-calculation'
import { filterUnit, operatorLabels, type PanoramaFilterNode } from './panorama-filter'

export function conditionLabel(rule: PanoramaFilterNode, names: Record<string, string>): string {
  if ('rules' in rule) {
    const conjunction = rule.mode === 'all' ? ' 且 ' : ' 或 '
    return '（' + rule.rules.map(child => conditionLabel(child, names)).join(conjunction) + '）'
  }
  if (rule.field === 'expression') return displayPanoramaExpression(rule.value)
  const field = names[rule.field] + ' ' + operatorLabels[rule.op]
  if (rule.op === 'empty' || rule.op === 'present') return field
  const value = rule.op === 'between' ? rule.value + '–' + rule.end : rule.value
  return field + ' ' + value + filterUnit(rule.field)
}
