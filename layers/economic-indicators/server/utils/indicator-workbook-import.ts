import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { and, eq, inArray } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { createError } from 'h3'
import { z } from 'zod'
import { compareFileContentIdentity } from '#core/server/utils/file-identity'
import { resolveInsideRoot } from '#core/server/utils/file-store-contract'
import { activePostgresPhysicalIntent, lockPostgresFile, postgresFileIdentity, readPostgresFile } from '#core/server/utils/file-store-postgres'
import { matchPostgresDirectoryCandidates } from '#core/server/utils/enterprise-directory-postgres'
import { BATCH_CANDIDATE_MATCH_LIMIT } from '#core/lib/core/enterprise-batch-supplement'
import { usePostgresDirectoryDb } from '../../../../db/postgresql/client'
import { recordFileImport } from '../../../sme-roster/public'
import { indicatorAdoption as ad, indicatorValue as val } from '../../../../db/postgresql/indicator-tables'
import { metrics } from '../../lib/metrics'
import { label, reported } from '../../lib/reported-value'
import type { WorkbookItem, WorkbookReceipt } from '../../lib/workbook'
import { workbookRows } from './indicator-workbook'
import { recordMaterialIn } from './indicator-store'

const id = z.number().int().positive().safe()
export const workbookInput = z.strictObject({
  fileId: id, basis: label, sheet: label.optional(), headerRow: id.optional(),
  nameColumn: z.string().regex(/^[A-Z]{1,3}$/).optional(), usccColumn: z.string().regex(/^[A-Z]{1,3}$/).optional(),
  columns: z.record(z.string().regex(/^[A-Z]{1,3}$/), z.strictObject({
    metric: z.enum([...metrics, 'skip']).optional(), year: z.number().int().min(1000).max(9999).optional(), unit: label.optional(),
  })).optional(),
  identities: z.record(z.string().regex(/^[1-9]\d*$/), id).optional(),
  reviewedNames: z.record(z.string().regex(/^[1-9]\d*$/), label).optional(),
  signature: z.string().regex(/^[a-f0-9]{64}$/).optional(),
})
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex')
const fail = (statusCode: number, message: string) => createError({ statusCode, message })
function amounts(raw: string, unit: string) {
  const value = raw.trim().normalize('NFKC')
  const interval = /^(-?\d+(?:\.\d+)?)\s*(?:至|~|–|—|-)\s*(-?\d+(?:\.\d+)?)$/.exec(value)
  if (interval) return { lower: interval[1], upper: interval[2] }
  if (value.startsWith('≥')) return { lower: value.slice(1).trim() }
  if (value.startsWith('≤')) return { upper: value.slice(1).trim() }
  return { amount: unit === '%' ? value.replace(/%$/, '') : value }
}
async function evaluate(db: NodePgDatabase, workbook: Awaited<ReturnType<typeof workbookRows>>, input: z.infer<typeof workbookInput>) {
  const sources = [...new Map(workbook.cells.map(cell => [cell.row, { key: cell.row, name: input.reviewedNames?.[cell.row] ?? cell.name, uscc: cell.uscc }])).values()]
  const matches = new Map<number, Awaited<ReturnType<typeof matchPostgresDirectoryCandidates>>['rows'][number]>()
  for (let start = 0; start < sources.length; start += BATCH_CANDIDATE_MATCH_LIMIT) {
    const response = await matchPostgresDirectoryCandidates(db, { rows: sources.slice(start, start + BATCH_CANDIDATE_MATCH_LIMIT) })
    for (const row of response.rows) matches.set(Number(row.key), row)
  }
  const ids = [...new Set([...matches.values()].flatMap(m => m.candidates.map(c => c.id)))]
  const current = await db.select({ value: val }).from(ad).innerJoin(val, eq(val.id, ad.valueId))
    .where(and(inArray(ad.enterpriseId, ids), eq(ad.basis, input.basis), eq(ad.isCurrent, true)))
  const key = (enterpriseId: number | null, metric: string | null, year: number | null) => JSON.stringify([enterpriseId, metric, year])
  const adopted = new Map(current.map(({ value }) => [key(value.enterpriseId, value.metric, value.year), value]))
  const columns = new Map(workbook.columns.map(col => [col.column, col]))
  return workbook.cells.map(cell => {
    const match = matches.get(cell.row)!
    const candidates = match.candidates.map(({ id, name, uscc }) => ({ id, name, uscc }))
    const explicit = input.identities?.[cell.row]
    const selected = explicit ? candidates.find(c => c.id === explicit) : match.status === 'matched' && (!cell.uscc || match.candidates[0]?.matchReasons.includes('uscc')) ? candidates[0] : undefined
    const enterpriseId = selected?.id ?? null
    const { metric, unit, year } = columns.get(cell.column)!
    const data = { locator: cell.locator, originalValue: cell.originalValue, metric, unit, ...amounts(cell.originalValue, unit) }
    const parsed = reported.safeParse(data)
    const issue = !enterpriseId ? '请核对企业身份' : !metric ? '请选择指标或跳过此列' : !year ? '请确认数据年度' : !unit ? '请确认单位' : parsed.error?.issues[0]?.message ?? ''
    const item: WorkbookItem = { ...cell, candidates, enterpriseName: selected?.name ?? null, enterpriseId, metric, year, unit, issue, current: adopted.get(key(enterpriseId, metric, year)) ?? null }
    return { item, value: parsed.data, name: selected?.name ?? cell.name }
  })
}

export async function importWorkbook(input: z.infer<typeof workbookInput>, root: string) {
  const db = usePostgresDirectoryDb()
  const file = await readPostgresFile(db, input.fileId)
  if (file.removedAt || !/\.xlsx$/i.test(file.filename)) throw fail(400, '请选择文件库中有效的 XLSX 原件。')
  const path = resolveInsideRoot(root, file.relPath)
  if (!path) throw fail(400, '原件位置无效。')
  const bytes = await readFile(path).catch(() => { throw fail(404, '原件不可读取，请检查文件库后重试。') })
  const identity = postgresFileIdentity(file)
  if (compareFileContentIdentity(identity, { bytes: bytes.length, sha256: hash(bytes) })) throw fail(409, '原件内容与登记版本不同，请核对文件。')
  const workbook = await workbookRows(bytes, input)
  const material = file.filename.slice(0, 255) + ' · 文件 #' + file.id + ' · SHA256 ' + identity.sha256
  return db.transaction(async tx => {
    if (input.signature) {
      await lockPostgresFile(tx, file.id)
      const latest = await readPostgresFile(tx, file.id)
      if (latest.removedAt || latest.sha256 !== identity.sha256 || await activePostgresPhysicalIntent(tx, file.id)) {
        throw fail(409, '原件版本或状态已变化，请重新预检。')
      }
    }
    const evaluated = await evaluate(tx, workbook, input)
    const items = evaluated.map(e => e.item)
    const ready = !workbook.identityIssue && items.length > 0 && items.every(item => !item.issue)
    const source = [file.id, identity.sha256, workbook.sheet, input.basis,
      items.map(i => [i.locator, i.enterpriseId, i.year, i.metric, i.unit])]
    const requestHash = hash(JSON.stringify(source))
    const signature = hash(JSON.stringify([requestHash, items.map(item => item.current?.id)]))
    if (!input.signature) return { headings: workbook.headings, identityIssue: workbook.identityIssue, material, sheets: workbook.sheets, sheet: workbook.sheet, columns: workbook.columns, items, sha256: identity.sha256, ready, signature }
    if (!ready) throw fail(409, '请处理预检中标出的问题后重试。')
    return recordFileImport(tx, { kind: 'indicator_workbook', fileId: file.id, sha256: identity.sha256, requestHash }, async () => {
      if (input.signature !== signature) throw fail(409, '预检内容已变化，请重新预检。')
      const saved: WorkbookReceipt['items'] = []
      for (const { item, value, name } of evaluated) {
        const scope = { enterpriseId: item.enterpriseId!, year: item.year!, basis: input.basis }
        const { values } = await recordMaterialIn(tx, { ...scope, material, values: [value!] })
        saved.push({ ...scope, name, metric: value!.metric, locator: item.locator, valueId: values[0]!.id })
      }
      return saved.map(item => ({ ...item, ok: true as const, kind: 'indicator_value', ref: String(item.valueId) }))
    })
  })
}
