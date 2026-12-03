import { expect, it } from 'vitest'
import { primaryAriaSort, toggleTableSort, type TableSort } from '../../../layers/core/lib/table-sort'

it('appends new keys and reverses an existing key without changing its priority or the displayed snapshot', () => {
  const displayed: TableSort[] = [{ field: 'name', direction: 'asc' }]
  const requested = toggleTableSort(toggleTableSort(displayed, 'code'), 'name')
  expect(requested).toEqual([{ field: 'name', direction: 'desc' }, { field: 'code', direction: 'asc' }])
  expect(primaryAriaSort(displayed, 'name')).toBe('ascending')
  expect(primaryAriaSort(requested, 'name')).toBe('descending')
  expect(primaryAriaSort(requested, 'code')).toBeUndefined()
})
