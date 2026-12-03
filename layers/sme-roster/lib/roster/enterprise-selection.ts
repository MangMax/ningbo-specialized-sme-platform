import type { RosterEnterpriseFilter, RosterEnterpriseDifference, RosterState } from './enterprise-roster-projection'
import { TITLE_ORDER } from '../labels'
import type { ledgerOrderFields, OrderRule } from './table-order'

export interface EnterpriseSelection {
  id: number
  uscc: string | null
  district: string | null
  name: string
  year: number | null
  rank: number
  state: RosterState
  difference: RosterEnterpriseDifference
}
function orderValue(row: EnterpriseSelection, field: typeof ledgerOrderFields[number]) {
  if (field === 'title') return row.rank === TITLE_ORDER.length ? null : row.rank
  if (field === 'recognition') return row.year
  return row[field]
}

export function compareEnterpriseSelection(sort: RosterEnterpriseFilter['sort'], a: EnterpriseSelection, b: EnterpriseSelection, rules?: OrderRule<typeof ledgerOrderFields[number]>[]) {
  if (rules) {
    for (const { field, direction } of rules) {
      const left = orderValue(a, field)
      const right = orderValue(b, field)
      if (left === right) continue
      if (left == null) return 1
      if (right == null) return -1
      const comparison = typeof left === 'number' && typeof right === 'number' ? left - right : String(left).localeCompare(String(right))
      if (comparison) return direction === 'asc' ? comparison : -comparison
    }
    return a.id - b.id
  }
  if (sort === 'title' && a.rank !== b.rank) return a.rank - b.rank
  if (sort !== 'name' && sort !== 'title' && a.year !== b.year) return a.year == null ? 1 : b.year == null ? -1 : b.year - a.year
  return a.name.localeCompare(b.name) || a.id - b.id
}
