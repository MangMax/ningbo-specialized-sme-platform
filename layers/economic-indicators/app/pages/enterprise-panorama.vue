<script setup lang="ts">
import { extractFetchErrorStatus } from '#core/lib/auth-redirect'
import TableToolbar from '#core/app/components/TableToolbar.vue'
import { useResizeObserver } from '@vueuse/core'
import TableColumnMenu from '#core/app/components/TableColumnMenu.vue'
import { FileDown } from '@lucide/vue'
import { encodeTableSort, describeTableSort, primaryAriaSort, readTableSort, toggleTableSort } from '#core/lib/table-sort'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import TableSortSettings from '#core/app/components/TableSortSettings.vue'
import { conditionLabel } from '../../lib/panorama-condition-label'
import type { PanoramaFilter } from '../../lib/panorama-filter'
import TableActiveSorts from '#core/app/components/TableActiveSorts.vue'
import TableSortHeading from '#core/app/components/TableSortHeading.vue'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '#core/app/components/ui/empty'
import { Button } from '#core/app/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import { displayRevenue, type IndicatorScope } from '../../lib/contracts'
import { annualSortKey, selectableSortFields, sortLabels, labels, panoramaFields, panoramaYears, sortFields, type AnnualCell, type PanoramaConditions, type PanoramaResult, type PanoramaRow, type PanoramaSort } from '../../lib/panorama'
import type { Metric } from '../../lib/metrics'
import PanoramaFilters from '../components/PanoramaFilters.vue'
import PanoramaProvenance from '../components/PanoramaProvenance.vue'

useHead({ title: '企业综合查询' })
const conditions = ref<PanoramaConditions>({ year: new Date().getFullYear(), basis: '年度实绩', sorts: [] })
const page = ref(1)
const limit = ref(25)
const { user, order, hidden, visible, configure, selectUser, reset } = useTableColumns('enterprise-panorama', panoramaFields, ['name'])
const target = computed(() => {
  const { year, basis, district, sorts, filter } = conditions.value
  return { year, basis, district, filter: filter?.rules.length ? JSON.stringify(filter) : undefined, sort: encodeTableSort(sorts), page: page.value, limit: limit.value }
})
const displayed = shallowRef<{ result: PanoramaResult; query: typeof target.value }>()
const loading = ref(false)
const error = ref(false)
let request = 0
async function load() {
  const generation = ++request
  const query = target.value
  loading.value = true
  error.value = false
  try {
    const result = await $fetch<PanoramaResult>('/api/economic-indicators/panorama', { query, retry: 0 })
    if (generation === request) displayed.value = { result, query }
  } catch { if (generation === request) error.value = true }
  finally { if (generation === request) loading.value = false }
}
watch(target, load, { immediate: true })
const exporting = ref(false)
const daily = ref(false)
const exportFailure = ref('')
let exportRequest: AbortController | undefined
function invalidateExport() {
  exportRequest?.abort()
  exportRequest = undefined
  exportFailure.value = ''
  exporting.value = false
}
watch([target, displayed, () => visible.value.join(',')], invalidateExport, { flush: 'sync' })
onBeforeUnmount(invalidateExport)
async function download(isDaily: boolean) {
  if (!displayed.value || loading.value || exporting.value) return
  const { page: _page, limit: _limit, ...filters } = displayed.value.query
  daily.value = isDaily
  const query = { ...filters, ...(isDaily ? { report: 'daily' } : { columns: visible.value.join(',') }) }
  const controller = new AbortController()
  exportRequest = controller
  exporting.value = true
  try {
    const blob = await $fetch<Blob>('/api/economic-indicators/panorama-export', { query, responseType: 'blob', retry: 0, signal: controller.signal })
    if (controller.signal.aborted) return
    exportFailure.value = ''
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = (isDaily ? '日常统计-' : '企业综合查询-') + query.year + '.xlsx'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (error) {
    if (!controller.signal.aborted) {
      exportFailure.value = isDaily && extractFetchErrorStatus(error) === 422
        ? '部分内容超长或含不支持的字符，无法完整写入 Excel。请核对数据后重新导出。'
        : '查询结果和列顺序已保留。'
    }
  } finally {
    if (exportRequest === controller) {
      exporting.value = false
      exportRequest = undefined
    }
  }
}
function apply(next: PanoramaConditions) {
  conditions.value = next
  page.value = 1
}
const editor = ref<InstanceType<typeof PanoramaFilters>>()
const sortOptions = computed(() => {
  const names = sortLabels(conditions.value.year)
  return Object.fromEntries(selectableSortFields.map(field => [field, names[field]!]))
})
function removeChip(key: string) {
  if (!key.startsWith('rule-')) { apply({ ...conditions.value, [key]: undefined }); return }
  const filter = conditions.value.filter!
  const rules = filter.rules.filter((_, i) => i !== Number(key.slice(5)))
  apply({ ...conditions.value, filter: rules.length ? { ...filter, rules } : undefined })
}
const chips = computed(() => {
  const { district } = conditions.value
  const group = conditions.value.filter
  const fieldLabels = sortLabels(conditions.value.year)
  return [
    ...(group?.rules.map((rule, i) => ({
      key: 'rule-' + i, editable: true,
      label: (i ? (group.mode === 'all' ? '且 ' : '或 ') : '') + conditionLabel(rule, fieldLabels),
    })) ?? []),
    ...(district ? [{ key: 'district', label: '区县：' + district }] : []),
  ]
})
const sorts = computed({
  get: () => conditions.value.sorts,
  set: (sorts: PanoramaSort[]) => apply({ ...conditions.value, sorts }),
})
const selection = ref<{ name: string; scope: IndicatorScope; valueId: number }>()
const years = computed(() => panoramaYears(displayed.value?.query.year ?? conditions.value.year))
function trace(row: PanoramaRow, metric: Metric, year: number, value: AnnualCell) {
  selection.value = { name: row.name, valueId: value.valueId, scope: { enterpriseId: row.id, metric, year, basis: value.basis } }
}
const resultSorts = computed(() => readTableSort(displayed.value?.query.sort, sortFields))
type Column = typeof panoramaFields[number]
type SortField = PanoramaSort['field']
function moveColumn(field: Column, step: -1 | 1) {
  const neighbor = visible.value[visible.value.indexOf(field) + step]
  if (!neighbor) return
  const next = [...order.value]
  const a = next.indexOf(field), b = next.indexOf(neighbor)
  next[a] = neighbor
  next[b] = field
  configure(next, hidden.value)
}
function setColumnSort(field: SortField, direction?: 'asc' | 'desc') {
  if (!direction) sorts.value = sorts.value.filter(rule => rule.field !== field)
  else if (sorts.value.some(rule => rule.field === field)) {
    sorts.value = sorts.value.map(rule => rule.field === field ? { field, direction } : rule)
  } else sorts.value = [...sorts.value, { field, direction }]
}
const frozenThrough = ref<string>()
const tableArea = ref<HTMLElement>()
const widths = shallowRef<Record<string, number>>({})
const leaves = computed(() => visible.value.flatMap((field): string[] =>
  field === 'name' || field === 'district' || field === 'uscc' ? [field] : years.value.map((_, i) => annualSortKey(field, i - 3))))
function measure() {
  const measured: Record<string, number> = {}
  for (const head of tableArea.value?.querySelectorAll<HTMLElement>('thead [data-leaf]') ?? []) {
    measured[head.dataset.leaf!] = head.getBoundingClientRect().width
  }
  widths.value = measured
}
useResizeObserver(() => {
  // Reattach when pagination, column visibility or ordering replaces the headers.
  if (!displayed.value?.result.rows.length || !leaves.value.length) return []
  return Array.from(tableArea.value?.querySelectorAll<HTMLElement>('thead [data-leaf]') ?? [])
}, measure)
watch([displayed, leaves, tableArea], measure, { flush: 'post' })
const frozenOffsets = computed(() => {
  const offsets: Record<string, number> = {}
  let left = 0
  const end = leaves.value.indexOf(frozenThrough.value ?? '')
  for (const field of leaves.value.slice(0, end + 1)) {
    offsets[field] = left
    left += widths.value[field] ?? 0
  }
  return offsets
})
function pinStyle(field: string) {
  const offset = frozenOffsets.value[field]
  return offset === undefined ? undefined : { '--pin-left': offset + 'px' }
}
const exportingPrevious = computed(() => {
  const previous = displayed.value?.query
  const next = target.value
  return previous && (['year', 'basis', 'district', 'filter', 'sort'] as const).some(key => previous[key] !== next[key])
})
const previousDescription = computed(() => {
  if (!displayed.value) return undefined
  const { query, result } = displayed.value
  const group: PanoramaFilter | undefined = query.filter && query.filter.length ? JSON.parse(query.filter) : undefined
  const applied = group?.rules.map(rule => conditionLabel(rule, sortLabels(query.year))).join(group.mode === 'all' ? ' 且 ' : ' 或 ')
  const filters = [query.year + ' 年', query.basis, query.district, applied,
    describeTableSort(query.sort, sortLabels(query.year))]
  return '保留上次成功结果：' + filters.filter(Boolean).join(' · ') + '，第 ' + query.page + ' 页，共 ' + result.total + ' 家。'
})
function clearFilters() {
  apply({ ...conditions.value, filter: undefined, district: undefined })
}
</script>

<template>
  <WorkspacePage title="企业综合查询">
    <DataTableCard toolbar-label="综合查询条件与显示列" :body-busy="loading">
      <template #toolbar>
        <TableToolbar>
          <template #filter-trigger>
            <PanoramaFilters ref="editor" :conditions="conditions" @apply="apply" />
          </template>
          <template #sort>
            <TableSortSettings v-model="sorts" :labels="sortOptions" />
          </template>
          <template #columns>
            <TableColumnSettings :user="user" :order="order" :hidden="hidden" :labels="labels" :required-fields="['name']" @configure="configure" @select-user="selectUser" @reset="reset" />
          </template>
          <template #actions>
            <Button size="sm" variant="outline" :disabled="!displayed || loading || exporting" @click="download(false)"><FileDown aria-hidden="true" />{{ exporting && !daily ? '正在导出…' : exportingPrevious ? '导出上次成功结果' : '导出全部结果' }}</Button>
            <Button size="sm" variant="outline" :disabled="!displayed || loading || exporting" @click="download(true)"><FileDown aria-hidden="true" />{{ exporting && daily ? '正在导出…' : exportingPrevious ? '导出上次日常统计' : '导出日常统计' }}</Button>
          </template>
        </TableToolbar>
        <ActiveFilterBar :items="chips" @edit="editor?.edit(Number($event.slice(5)))" @remove="removeChip" @clear="clearFilters" />
        <TableActiveSorts v-model="sorts" :labels="sortLabels(conditions.year)" />
      </template>
      <template #status>
        <TableFailureState v-if="exportFailure" :title="exporting ? '正在重新导出工作簿' : '工作簿导出失败'" compact
          :description="exportFailure" retry-label="重新导出" pending-label="正在导出…" :pending="exporting" @retry="download(daily)" />
        <TableLoadingStatus kind="economic-indicators" :loading="loading" label="正在查询企业…" />
        <TableFailureState v-if="error" title="综合查询失败" :compact="!!displayed" :description="previousDescription" @retry="load" />
      </template>
      <div ref="tableArea" class="data-table-scroll max-sm:scroll-ps-28" :class="{ 'explicit-pins': frozenThrough !== undefined }">
        <Table v-if="displayed?.result.rows.length" class="data-table w-max min-w-full">
          <TableHeader><TableRow>
            <TableHead :colspan="field === 'name' || field === 'district' || field === 'uscc' ? 1 : years.length" :rowspan="field === 'name' || field === 'district' || field === 'uscc' ? 2 : 1" v-for="field in visible" :key="field" :data-column="field" :data-leaf="['name','district','uscc'].includes(field) ? field : undefined"
              :class="{ pinned: pinStyle(field) || pinStyle(field + '@-3') }" :style="pinStyle(field) ?? pinStyle(field + '@-3')" :aria-sort="primaryAriaSort(resultSorts, field)">
              <span v-if="field !== 'name' && field !== 'uscc' && field !== 'district'">{{ labels[field] }}</span>
              <span v-else class="inline-flex items-center"><TableSortHeading :field="field" :label="labels[field]" :rules="resultSorts" @sort="sorts = toggleTableSort(sorts, field)" />
              <TableColumnMenu :label="labels[field]" :direction="sorts.find(rule => rule.field === field)?.direction"
                :can-left="visible[0] !== field" :can-right="visible.at(-1) !== field" :frozen="!!frozenThrough"
                @move="moveColumn(field, $event)" @sort="setColumnSort(field, $event)"
                @filter="editor?.editField(field)" @freeze="frozenThrough = field" @unfreeze="frozenThrough = ''" /></span>
            </TableHead>
          </TableRow><TableRow>
            <template v-for="field in visible" :key="field">
              <template v-if="field !== 'name' && field !== 'uscc' && field !== 'district'">
                <TableHead v-for="(year, i) in years" :key="year" :data-leaf="annualSortKey(field, i - 3)" :class="{ pinned: pinStyle(annualSortKey(field, i - 3)) }" :style="pinStyle(annualSortKey(field, i - 3))" :aria-sort="primaryAriaSort(resultSorts, annualSortKey(field, i - 3))">
                  <span class="inline-flex items-center"><TableSortHeading :field="annualSortKey(field, i - 3)" :label="labels[field] + ' ' + year + ' 年'" :short-label="year + ' 年'"
                    :rules="resultSorts" @sort="sorts = toggleTableSort(sorts, annualSortKey(field, i - 3))" />
                  <TableColumnMenu :label="labels[field] + ' ' + year + ' 年'" :direction="sorts.find(rule => rule.field === annualSortKey(field, i - 3))?.direction"
                :can-left="visible[0] !== field" :can-right="visible.at(-1) !== field" :frozen="!!frozenThrough" grouped
                @move="moveColumn(field, $event)" @sort="setColumnSort(annualSortKey(field, i - 3), $event)"
                @filter="editor?.editField(annualSortKey(field, i - 3))" @freeze="frozenThrough = annualSortKey(field, i - 3)" @unfreeze="frozenThrough = ''" /></span>
                </TableHead>
              </template>
            </template>
          </TableRow></TableHeader>
          <TableBody><TableRow v-for="row in displayed.result.rows" :key="row.id">
            <template v-for="field in visible" :key="field">
            <TableCell v-if="field === 'name' || field === 'district' || field === 'uscc'" :data-column="field" :class="{ pinned: pinStyle(field) }" :style="pinStyle(field)">
              <template v-if="field === 'name'">
                <span class="block max-sm:max-w-24 max-sm:text-balance max-sm:whitespace-normal max-sm:break-words">{{ row.name }}</span>
                <span v-if="visible.includes('uscc') && row.uscc" class="mt-1 block max-w-[10ch] break-all whitespace-normal font-mono text-xs text-muted-foreground sm:hidden" :aria-label="'统一社会信用代码 ' + row.uscc">{{ row.uscc }}</span>
              </template>
              <template v-else-if="field === 'uscc' || field === 'district'">{{ row[field] ?? '—' }}</template>
            </TableCell>
            <template v-else>
              <TableCell v-for="(year, i) in years" :key="year" class="align-top" :class="{ pinned: pinStyle(annualSortKey(field, i - 3)) }" :style="pinStyle(annualSortKey(field, i - 3))">
                <div v-for="value in row.annual[field]?.[year]" :key="value.valueId">
                  <Button size="sm" variant="link" class="h-auto px-0" :title="value.basis" :aria-label="[row.name, labels[field], year, value.basis, '查看出处'].join('，')" @click="trace(row, field, year, value)">{{ displayRevenue(value) }}</Button>
                </div>
                <span v-if="!row.annual[field]?.[year]?.length">未提供</span>
              </TableCell>
            </template>
            </template>
          </TableRow></TableBody>
        </Table>
        <Empty v-else-if="displayed && !loading && !error">
          <EmptyHeader>
            <EmptyTitle>{{ chips.length ? '没有符合条件的企业' : '暂无可查询的企业' }}</EmptyTitle>
            <EmptyDescription>{{ chips.length ? '可调整查询条件，或清除筛选查看全部企业。' : '请先在企业基础库登记企业。' }}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent v-if="chips.length"><Button size="sm" variant="outline" @click="clearFilters">清除筛选</Button></EmptyContent>
        </Empty>
      </div>
      <template #footer><TablePagination v-if="displayed?.result.total" in-card unit="家" :page="displayed.query.page" :total="displayed.result.total" :page-size="displayed.query.limit" :max-page-size="100" :loading="loading || error" @update:page="page = $event" @update:page-size="limit = $event; page = 1" /></template>
    </DataTableCard>
    <PanoramaProvenance v-if="selection" v-bind="selection" @close="selection = undefined" @refresh="selection = undefined; load()" />
  </WorkspacePage>
</template>

<style scoped>
@media (width < 40rem) {
  [data-column="uscc"] { display: none; }
  .data-table-scroll:not(.explicit-pins) [data-column="name"] {
    position: sticky;
    left: 0;
    box-shadow: inset -1px 0 var(--border-secondary);
  }
  th[data-column="name"] { z-index: var(--z-sticky-head); }
  td[data-column="name"] {
    z-index: var(--z-sticky-cell);
    background: var(--card);
  }
  tbody tr:hover > td {
    background: color-mix(in oklch, var(--accent) 52%, var(--card));
  }
}
.pinned { position: sticky; left: var(--pin-left); box-shadow: inset -1px 0 var(--border-secondary); }
th.pinned { background: var(--surface-sunken); z-index: var(--z-sticky-head); }
td.pinned { background: var(--card); z-index: var(--z-sticky-cell); }
tbody tr:hover > td.pinned { background: color-mix(in oklch, var(--accent) 52%, var(--card)); }
</style>
