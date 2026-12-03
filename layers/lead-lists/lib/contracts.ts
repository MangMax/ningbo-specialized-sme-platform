import { z } from 'zod'

import { parseSort, rowSortFields } from './table-sort'

const text = (max: number) => z.string().trim().min(1).max(max).refine(value => value.isWellFormed() && !value.includes('\0'))
export const leadListId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const sourceRow = z.strictObject({
  rowNumber: leadListId,
  name: text(300),
  uscc: text(80).optional(),
  district: text(100).optional(),
  note: text(500).optional(),
})
export const leadSourceRows = z.array(sourceRow).min(1).max(2000).refine(rows => new Set(rows.map(row => row.rowNumber)).size === rows.length, '名单原行序号必须唯一')
const source = z.strictObject({
  fileId: leadListId,
  sourceLabel: text(120).optional(),
  acquiredOn: z.iso.date(),
  rows: leadSourceRows,
})

function validateBatch(batch: { fileId: number; rows: unknown[] }[], ctx: z.RefinementCtx) {
  if (new Set(batch.map(item => item.fileId)).size !== batch.length)
    ctx.addIssue({ code: 'custom', message: '同一批原件不可重复' })
  if (batch.reduce((total, item) => total + item.rows.length, 0) > 5000)
    ctx.addIssue({ code: 'custom', message: '一次最多登记 5000 行' })
}
export const versionInput = z.strictObject({
  series: text(120),
  channel: text(64),
  listType: text(64),
  acquiredOn: z.iso.date(),
  sources: z.array(source.partial({ acquiredOn: true })).min(1).max(50).superRefine(validateBatch),
})
export const appendInput = z.strictObject({ sources: z.array(source).min(1).max(50).superRefine(validateBatch) })
export const detailQuery = z.strictObject({
  sort: z.string().transform((raw, ctx) => {
    const rules = parseSort(raw, rowSortFields)
    if (rules) return rules
    ctx.addIssue({ code: 'custom', message: '名单行排序无效' })
    return z.NEVER
  }).optional(),
  page: z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  sourceId: z.coerce.number().pipe(leadListId).optional(),
  linked: z.enum(['all', 'linked', 'unlinked']).default('all'),
})
export type VersionInput = z.infer<typeof versionInput>
export type SourceInput = z.infer<typeof source>
export type DetailQuery = z.infer<typeof detailQuery>
export type LeadSourceSummary = {
  id: number
  sourceLabel: string | null
  acquiredOn: string
  fileId: number
  fileName: string
  filePath: string
  fileAvailable: boolean
  rowCount: number
  linkedRowCount: number
}
export type LeadVersionSummary = {
  id: number
  series: string
  channel: string
  listType: string
  acquiredOn: string
  sources: LeadSourceSummary[]
  sourceCount: number
  rowCount: number
  linkedRowCount: number
}
export type LeadRow = {
  sourceId: number
  id: number
  rowNumber: number
  name: string
  uscc: string | null
  district: string | null
  note: string | null
  enterpriseId: number | null
}
export type LeadVersionDetail = LeadVersionSummary & { rows: LeadRow[]; page: number; pageSize: number; total: number }
export type LeadCatalog = {
  versions: LeadVersionSummary[]
  channels: { code: string; name: string }[]
  listTypes: { code: string; name: string }[]
}
