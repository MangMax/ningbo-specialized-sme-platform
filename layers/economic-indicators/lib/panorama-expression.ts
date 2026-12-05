import { metricLabels, metrics, type Metric } from './metrics'

const identityLabels = { 企业名称: 'name', 统一社会信用代码: 'uscc', 区县: 'district' } as const
const precedence: Record<string, number> = { '或': 1, '且': 2, '=': 3, '!=': 3, '>': 3, '<': 3, '>=': 3, '<=': 3, '+': 4, '-': 4, '*': 5, '/': 5 }
const aliases: Record<string, string> = { AND: '且', OR: '或', '并且': '且', '或者': '或', '−': '-', '×': '*', '÷': '/', '≥': '>=', '≤': '<=', '≠': '!=', '（': '(', '）': ')' }

export type Expression =
  | { type: 'number'; kind: 'literal'; value: string }
  | { type: 'text'; kind: 'text'; value: string }
  | { type: 'text'; kind: 'identity'; field: 'name' | 'uscc' | 'district' }
  | { type: 'number'; kind: 'metric'; metric: Metric; year: number }
  | { type: 'number' | 'boolean'; kind: 'binary'; operator: string; left: Expression; right: Expression }

export function parseExpression(source: string): Expression {
  if (source.length > 2000) throw new Error('表达式最多 2000 个字符。')
  const pattern = /\s+|\[[^\]\n]+\]|"(?:[^"\\]|\\["\\])*"|\d+(?:\.\d+)?|>=|<=|!=|[()（）+*/=<>−×÷≥≤≠-]|并且|或者|且|或|AND\b|OR\b/giy
  const tokens: string[] = []
  let offset = 0
  while (offset < source.length) {
    const token = pattern.exec(source)?.[0]
    if (!token) throw new Error('无法识别第 ' + (offset + 1) + ' 个字符。字段请放在方括号内。')
    offset = pattern.lastIndex
    if (token.trim()) tokens.push(aliases[token.toUpperCase()] ?? token)
    if (tokens.length > 160) throw new Error('表达式过长，请减少条件。')
  }
  let index = 0
  function operand(): Expression {
    const token = tokens[index++]
    if (token === '(') {
      const result = read(1)
      if (tokens[index++] !== ')') throw new Error('缺少右括号。')
      return result
    }
    if (token === '-') {
      const right = operand()
      if (right.type !== 'number') throw new Error('负号后需要数值。')
      return { kind: 'binary', type: 'number', operator: '-', left: { kind: 'literal', type: 'number', value: '0' }, right }
    }
    if (token?.startsWith('[')) {
      const label = token.slice(1, -1).trim()
      if (Object.hasOwn(identityLabels, label)) return { kind: 'identity', type: 'text', field: identityLabels[label as keyof typeof identityLabels] }
      const parts = /^(.*?)\s*(\d{4})\s*年?$/.exec(label)
      const metric = metrics.find(key => metricLabels[key] === parts?.[1]?.trim())
      if (!parts || !metric) throw new Error('未知字段：' + label)
      return { kind: 'metric', type: 'number', metric, year: Number(parts[2]) }
    }
    if (token?.startsWith('"')) return { kind: 'text', type: 'text', value: JSON.parse(token) }
    if (token && /^\d/.test(token) && token.length <= 100) return { kind: 'literal', type: 'number', value: token }
    throw new Error('此处需要字段、数值或用双引号括起的文本。')
  }
  function read(minimum: number): Expression {
    let left = operand()
    while (index < tokens.length) {
      const operator = tokens[index]!
      const priority = precedence[operator] ?? 0
      if (priority < minimum) break
      index++
      const right = read(priority + 1)
      if (priority <= 2 && (left.type !== 'boolean' || right.type !== 'boolean')) throw new Error('且、或两侧都需要比较条件。')
      if (priority === 3 && (left.type !== right.type || left.type === 'boolean' || (left.type === 'text' && !['=', '!='].includes(operator)))) throw new Error('比较两侧的类型须一致，文本支持 = 和 !=。')
      if (priority > 3 && (left.type !== 'number' || right.type !== 'number')) throw new Error('加减乘除两侧都需要数值。')
      left = { kind: 'binary', type: priority > 3 ? 'number' : 'boolean', operator, left, right }
    }
    return left
  }
  const result = read(1)
  if (index !== tokens.length) throw new Error('请检查括号或相邻条件之间的运算符。')
  if (result.type !== 'boolean') throw new Error('请添加比较条件，例如 > 100。')
  return result
}
