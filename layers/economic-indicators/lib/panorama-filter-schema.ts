import { z } from 'zod'
import { selectableSortFields } from './panorama'
import { filterDepthLimit, filterRuleLimit, operatorLabels, ruleCount, validRule, type FilterOperator, type PanoramaFilter } from './panorama-filter'

const ruleSchema = z.strictObject({
  field: z.enum([...selectableSortFields, 'expression']),
  op: z.enum(Object.keys(operatorLabels) as FilterOperator[]),
  value: z.string().max(2000),
  end: z.string().max(200).optional(),
}).refine(validRule, '条件与字段类型不匹配，或范围无效。')

function groupSchema(depth: number): z.ZodType<PanoramaFilter> {
  const child = depth === 1 ? ruleSchema : z.union([ruleSchema, groupSchema(depth - 1)])
  return z.strictObject({
    mode: z.enum(['all', 'any']),
    rules: z.array(child).min(1).max(filterRuleLimit),
  })
}

export const panoramaFilterSchema = groupSchema(filterDepthLimit).refine(
    group => ruleCount(group) <= filterRuleLimit, '筛选条件总数超出限制。',
  )
