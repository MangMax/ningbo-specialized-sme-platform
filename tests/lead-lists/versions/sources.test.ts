import { expect, it } from 'vitest'
import { appendInput, detailQuery, versionInput } from '../../../layers/lead-lists/lib/contracts'
import { leadIdentityCounts, matchingLeadRows } from '../../../layers/lead-lists/lib/row-identity'

it('bounds each original and the whole submission, requiring an explicit receipt date on append', () => {
  const source = (fileId: number, size: number) => ({ fileId, acquiredOn: '2026-12-02',
    rows: Array.from({ length: size }, (_, i) => ({ rowNumber: i + 1, name: '企业' })) })
  const ok = (sources: unknown[]) => appendInput.safeParse({ sources }).success
  expect(ok([source(1, 2000), source(2, 2000), source(3, 1000)])).toBe(true)
  expect(ok([source(1, 2000), source(2, 2000), source(3, 1001)])).toBe(false)
  expect(ok([source(1, 2001)])).toBe(false)
  expect(ok([source(1, 1), source(1, 1)])).toBe(false)
  expect(ok(Array.from({ length: 51 }, (_, i) => source(i + 1, 1)))).toBe(false)
  const undated = { fileId: 1, rows: [{ rowNumber: 1, name: '企业' }] }
  expect(ok([undated])).toBe(false)
  const version = { series: '走访', channel: 'research', listType: 'lead', acquiredOn: '2026-11-01' }
  expect(versionInput.safeParse({ ...version, sources: [undated] }).success).toBe(true)
  expect(versionInput.safeParse({ ...version, ...undated }).success).toBe(false)
})

it('compares normalized codes when both are present and falls back to names when one is missing', () => {
  const counts = leadIdentityCounts([{ name: '甲（公司）', uscc: 'Ａ１' }, { name: '甲公司' }, { name: '甲 公司', uscc: 'B2' }])
  expect(matchingLeadRows(counts, { name: '另一名称', uscc: 'a1' })).toBe(1)
  expect(matchingLeadRows(counts, { name: '甲公司', uscc: 'A1' })).toBe(2)
  expect(matchingLeadRows(counts, { name: '甲 公司' })).toBe(3)
  expect(matchingLeadRows(counts, { name: '甲 公司', uscc: 'C3' })).toBe(1)
})

it('accepts ordered row sort fields and rejects ambiguous or unsupported fields', () => {
  expect(detailQuery.safeParse({ sort: 'district:desc,rowNumber:asc' }).success).toBe(true)
  for (const sort of ['district:desc,district:asc', 'series:asc', 'name:sideways'])
    expect(detailQuery.safeParse({ sort }).success).toBe(false)
})
