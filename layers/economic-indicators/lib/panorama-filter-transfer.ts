import { z } from 'zod'
import { filterDepthLimit, filterRuleLimit, ruleCount, type PanoramaFilter, type PanoramaFilterNode } from './panorama-filter'
import { panoramaFilterSchema } from './panorama-filter-schema'

export const transferSizeLimit = 128 * 1024
export const transferSchema = z.strictObject({
  format: z.literal('enterprise-panorama-filter'),
  version: z.literal(1),
  year: z.number().int().min(1000).max(9999),
  basis: z.string().trim().min(1).max(500),
  filter: panoramaFilterSchema.refine(filter => JSON.stringify(filter).length <= 16000),
})
export type FilterTransfer = z.infer<typeof transferSchema>

export function readFilterTransfer(text: string): FilterTransfer {
  if (text.length > transferSizeLimit) throw new Error('条件文件过大。')
  let parsed: unknown
  try { parsed = JSON.parse(text) }
  catch { throw new Error('无法读取 JSON，请粘贴完整的条件内容。') }
  const result = transferSchema.safeParse(parsed)
  if (!result.success) throw new Error('条件格式、版本或字段无效，请使用企业综合查询导出的条件。')
  return result.data
}

function conditionDepth(node: PanoramaFilterNode): number {
  if (!('rules' in node)) return 0
  return 1 + Math.max(0, ...node.rules.map(conditionDepth))
}

export function joinFilterGroups(current: PanoramaFilter, imported: PanoramaFilter, mode: PanoramaFilter['mode']): PanoramaFilter {
  if (!current.rules.length) return imported
  const operands = (group: PanoramaFilter) => group.mode === mode || group.rules.length === 1 ? group.rules : [group]
  return { mode, rules: [...operands(current), ...operands(imported)] }
}

export function checkTransferLimits(filter: PanoramaFilter) {
  if (ruleCount(filter) > filterRuleLimit) throw new Error(`追加后超过 ${filterRuleLimit} 个条件，请减少条件后重试。`)
  if (conditionDepth(filter) > filterDepthLimit) throw new Error('追加后的条件组层级过深。')
  if (JSON.stringify(filter).length > 16000) throw new Error('追加后的筛选条件过长。')
}
