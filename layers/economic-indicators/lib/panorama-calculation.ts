import { metricLabels, type Metric } from './metrics'
import { labels } from './panorama'
import { parseExpression, type Expression } from './panorama-expression'
import type { PanoramaFilter, PanoramaRule } from './panorama-filter'

export type Operand =
  | { kind: 'metric'; metric: Metric; year: number }
  | { kind: 'number' | 'percent' | 'text'; value: string }
  | { kind: 'identity'; field: 'name' | 'uscc' | 'district' }
  | { kind: 'step'; id: number }
export interface CalculationStep { id: number; left: Operand; operator: string; right: Operand }
export interface Calculation { steps: CalculationStep[]; left: Operand; operator: string; right: Operand }

const precedence: Record<string, number> = { '或': 1, '且': 2, '=': 3, '!=': 3, '>': 3, '<': 3, '>=': 3, '<=': 3, '+': 4, '-': 4, '*': 5, '/': 5 }

const displayOperators: Record<string, string> = { '+': '+', '-': '−', '*': '×', '/': '÷', '>=': '≥', '<=': '≤', '!=': '≠' }
function write(node: Expression, parent = 0, right = false, display = false): string {
  switch (node.kind) {
    case 'metric': return display ? node.year + ' 年' + metricLabels[node.metric] : '[' + metricLabels[node.metric] + ' ' + node.year + ' 年]'
    case 'identity': return display ? labels[node.field] : '[' + labels[node.field] + ']'
    case 'text': return JSON.stringify(node.value)
    case 'literal': return node.value
    case 'binary': {
      const priority = precedence[node.operator]!
      if (display && node.operator === '/' && node.left.kind === 'literal' && node.right.kind === 'literal' && node.right.value === '100') return node.left.value + '%'
      const op = display ? displayOperators[node.operator] ?? node.operator : node.operator
      const text = write(node.left, priority, false, display) + ' ' + op + ' ' + write(node.right, priority, true, display)
      return priority < parent || (right && priority === parent) ? '(' + text + ')' : text
    }
  }
}

export function displayPanoramaExpression(source: string): string {
  return write(parseExpression(source), 0, false, true)
}

export function splitPanoramaExpression(source: string): PanoramaFilter | PanoramaRule {
  function split(node: Expression): PanoramaFilter | PanoramaRule {
    if (node.kind === 'binary' && (node.operator === '且' || node.operator === '或')) {
      const mode = node.operator === '且' ? 'all' : 'any'
      return { mode, rules: [split(node.left), split(node.right)].flatMap(child =>
        'rules' in child && child.mode === mode ? child.rules : [child]) }
    }
    return { field: 'expression', op: 'eq', value: write(node) }
  }
  return split(parseExpression(source))
}

export function joinPanoramaExpression(node: PanoramaRule | PanoramaFilter): string {
  function join(child: PanoramaRule | PanoramaFilter): Expression {
    if (!('rules' in child)) {
      if (child.field !== 'expression') throw new Error('仅算式条件可合并。')
      return parseExpression(child.value)
    }
    if (!child.rules.length) throw new Error('请添加条件。')
    return child.rules.map(join).reduce((left, right) => ({ kind: 'binary', type: 'boolean',
      operator: child.mode === 'all' ? '且' : '或', left, right }))
  }
  return write(join(node))
}

export const metricOperand = (year: number): Operand => ({ kind: 'metric', metric: 'revenue', year })

export function readCalculation(source: string, year: number): Calculation {
  if (!source) return {
    steps: [{ id: 1, left: metricOperand(year - 1), operator: '-', right: metricOperand(year - 2) }],
    left: { kind: 'step', id: 1 }, operator: '>', right: { kind: 'number', value: '' },
  }
  const root = parseExpression(source)
  if (root.kind !== 'binary' || precedence[root.operator] !== 3) throw new Error('请先选择要编辑的比较条件。')
  const steps: CalculationStep[] = []
  function read(node: Expression): Operand {
    switch (node.kind) {
      case 'literal': return { kind: 'number', value: node.value }
      case 'text': return { kind: 'text', value: node.value }
      case 'identity': return { kind: 'identity', field: node.field }
      case 'metric': return { kind: 'metric', metric: node.metric, year: node.year }
      case 'binary': {
        if (node.operator === '/' && node.left.kind === 'literal' && node.right.kind === 'literal' && node.right.value === '100') {
          return { kind: 'percent', value: node.left.value }
        }
        const left = read(node.left)
        const right = read(node.right)
        const id = steps.length + 1
        steps.push({ id, left, right, operator: node.operator })
        return { kind: 'step', id }
      }
    }
  }
  return { steps, left: read(root.left), right: read(root.right), operator: root.operator }
}

const decimal = /^-?\d+(?:\.\d+)?$/
export function calculationResult(draft: Calculation) {
  // Resolve only earlier steps. Bound expanded references before serializing the tree.
  const values = new Map<number, Expression>()
  const sizes = new Map<number, number>()
  const size = (op: Operand) => op.kind === 'step' ? sizes.get(op.id) ?? 1 : 1
  const used = new Set<number>()
  function read(op: Operand, context: string): Expression {
    switch (op.kind) {
      case 'step': {
        const node = values.get(op.id)
        if (!node) throw new Error(context + '引用的步骤已删除，请重新选择。')
        used.add(op.id)
        return node
      }
      case 'metric': return { ...op, type: 'number' }
      case 'identity': return { ...op, type: 'text' }
      case 'text': return { kind: 'text', type: 'text', value: op.value }
      default: {
        if (!decimal.test(op.value)) throw new Error(context + '需要填写数值。')
        const amount: Expression = { kind: 'literal', type: 'number', value: op.value }
        return op.kind === 'percent'
          ? { kind: 'binary', type: 'number', operator: '/', left: amount, right: { kind: 'literal', type: 'number', value: '100' } }
          : amount
      }
    }
  }
  for (const [i, step] of draft.steps.entries()) {
    const context = '步骤 ' + (i + 1) + ' 的'
    const left = read(step.left, context + '左项')
    const right = read(step.right, context + '右项')
    if (step.operator === '/' && right.kind === 'literal' && /^-?0+(\.0+)?$/.test(right.value)) throw new Error(context + '除数不能为零。')
    const count = size(step.left) + size(step.right) + 1
    if (count > 160) throw new Error('算式过长，请减少计算步骤。')
    sizes.set(step.id, count)
    values.set(step.id, { kind: 'binary', type: 'number', operator: step.operator, left, right })
  }
  const result = write({ kind: 'binary', type: 'boolean', operator: draft.operator,
    left: read(draft.left, '比较左侧'), right: read(draft.right, '比较右侧') })
  if (draft.steps.some(step => !used.has(step.id))) throw new Error('有计算步骤尚未使用，请引用其结果或删除该步骤。')
  parseExpression(result)
  return result
}
