import { computed, ref, type Ref } from 'vue'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import { archiveColumns, type ArchiveSort, type ArchiveSource, type ArchiveView } from '../../lib/platform/archive-columns'

export function useArchiveTable(source: ArchiveSource, view: Ref<ArchiveView>) {
  function preferences(mode: ArchiveView) {
    const labels = archiveColumns(source, mode)
    const fields = Object.keys(labels)
    return { ...useTableColumns('platform-' + source + ':' + mode, fields), fields, labels }
  }
  const tables = { records: preferences('records'), isolated: preferences('isolated') }
  const table = computed(() => tables[view.value])
  const rules = ref<Record<ArchiveView, ArchiveSort[]>>({ records: [], isolated: [] })
  const sorts = computed({
    get: () => rules.value[view.value],
    set: value => { rules.value[view.value] = value },
  })
  const sortQuery = computed(() => sorts.value.map(rule => rule.field + ':' + rule.direction).join(','))
  const sortChips = computed(() => sorts.value.map((rule, index) => {
    const label = table.value.labels[rule.field] + (rule.direction === 'asc' ? '升序' : '降序')
    return { key: rule.field, label: (index + 1) + '. ' + label, removeLabel: '移除排序：' + label }
  }))
  function removeSort(field: string) {
    sorts.value = sorts.value.filter(rule => rule.field !== field)
  }
  function toggleSort(field: string) {
    sorts.value = sorts.value.some(rule => rule.field === field)
      ? sorts.value.map(rule => rule.field === field ? { field, direction: rule.direction === 'asc' ? 'desc' : 'asc' } : rule)
      : [...sorts.value, { field, direction: 'asc' }]
  }
  return { tables, table, sorts, sortQuery, sortChips, removeSort, toggleSort }
}

/** Save the source query on its browser history entry when the user follows a record link. */
export function useArchiveReturn(
  source: ArchiveSource, view: Ref<ArchiveView>, sorts: Ref<ArchiveSort[]>,
  page: Ref<number>, pageSize: Ref<number>, filters: { key: string; field: Ref<string> }[],
) {
  function snapshot() {
    return {
      source, view: view.value, page: page.value, pageSize: pageSize.value,
      sorts: sorts.value.map(rule => ({ ...rule })),
      filters: Object.fromEntries(filters.map(({ key, field }) => [key, field.value])),
    }
  }
  const saved = window.history.state?.platformArchive as ReturnType<typeof snapshot> | undefined
  if (saved?.source === source) {
    view.value = saved.view
    sorts.value = saved.sorts
    page.value = saved.page
    pageSize.value = saved.pageSize
    for (const { key, field } of filters) field.value = saved.filters[key] ?? ''
  }
  let displayed: ReturnType<typeof snapshot> | undefined
  function saveReturn(event: MouseEvent) {
    if (displayed && event.target instanceof Element && event.target.closest('a[href]')) {
      window.history.replaceState({ ...window.history.state, platformArchive: displayed }, '')
    }
  }
  function remember(result: ReturnType<typeof snapshot>) { displayed = result }
  return { snapshot, remember, saveReturn }
}
