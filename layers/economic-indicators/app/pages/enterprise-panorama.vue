<script setup lang="ts">
import { ArrowDownUp, ArrowUp, ArrowDown, FileDown } from '@lucide/vue'
import { encodeTableSort, describeTableSort } from '#core/lib/table-sort'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import DataTableCard from '#core/app/components/DataTableCard.vue'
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
import { labels, panoramaFields, titleLabels, type PanoramaConditions, type PanoramaResult, type PanoramaRow, type PanoramaSort } from '../../lib/panorama'
import type { Metric } from '../../lib/metrics'
import PanoramaFilters from '../components/PanoramaFilters.vue'
import PanoramaProvenance from '../components/PanoramaProvenance.vue'

useHead({ title: '企业综合查询' })
const conditions = ref<PanoramaConditions>({ year: new Date().getFullYear() - 1, basis: '年度实绩', sorts: [] })
const page = ref(1)
const limit = ref(25)
const { user, order, hidden, visible, configure, selectUser, reset } = useTableColumns('enterprise-panorama', panoramaFields, ['name'])
const target = computed(() => {
  const { sorts, ...filters } = conditions.value
  return { ...filters, sort: encodeTableSort(sorts), page: page.value, limit: limit.value }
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
const exportFailed = ref(false)
let exportRequest: AbortController | undefined
function invalidateExport() {
  exportRequest?.abort()
  exportRequest = undefined
  exportFailed.value = false
  exporting.value = false
}
watch([target, displayed, () => visible.value.join(',')], invalidateExport, { flush: 'sync' })
onBeforeUnmount(invalidateExport)
async function download() {
  if (!displayed.value || loading.value || exporting.value) return
  const { page: _page, limit: _limit, ...filters } = displayed.value.query
  const query = { ...filters, asOf: displayed.value.result.asOf, columns: visible.value.join(',') }
  const controller = new AbortController()
  exportRequest = controller
  exporting.value = true
  try {
    const blob = await $fetch<Blob>('/api/economic-indicators/panorama-export', { query, responseType: 'blob', retry: 0, signal: controller.signal })
    if (controller.signal.aborted) return
    exportFailed.value = false
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = '企业综合查询-' + query.year + '.xlsx'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch {
    if (!controller.signal.aborted) exportFailed.value = true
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
const chips = computed(() => {
  const { district, title, revenueMin } = conditions.value
  return [
    ...(district ? [{ key: 'district', label: '区县：' + district }] : []),
    ...(title ? [{ key: 'title', label: '当前有效：' + titleLabels[title] }] : []),
    ...(revenueMin !== undefined ? [{ key: 'revenueMin', label: '营收 ≥ ' + revenueMin + ' 万元' }] : []),
  ]
})
const sortChips = computed(() => conditions.value.sorts.map((s, i) => ({ key: s.field, label: (i + 1) + '. ' + labels[s.field] + (s.direction === 'asc' ? '升序' : '降序') })))
const selection = ref<{ name: string; scope: IndicatorScope; valueId: number }>()
function trace(row: PanoramaRow, metric: Metric) {
  const value = row.indicators[metric]
  const query = displayed.value?.query
  if (value && query) selection.value = { name: row.name, valueId: value.valueId, scope: { enterpriseId: row.id, metric, year: query.year, basis: query.basis } }
}
function sortColumn(field: PanoramaSort['field']) {
  const sorts = conditions.value.sorts
  const existing = sorts.some(s => s.field === field)
  apply({ ...conditions.value, sorts: existing
    ? sorts.map(s => s.field !== field ? s : { field, direction: s.direction === 'asc' ? 'desc' : 'asc' })
    : [...sorts, { field, direction: 'asc' }] })
}
const resultSorts = computed(() => new Map(displayed.value?.query.sort?.split(',').map((s, i) => {
  const [field, direction] = s.split(':')
  return [field, { direction, priority: i + 1 }] as const
})))
const previousDescription = computed(() => {
  if (!displayed.value) return undefined
  const { query, result } = displayed.value
  const filters = [query.year + ' 年', query.basis, query.district, query.title && titleLabels[query.title],
    query.revenueMin !== undefined && '营收 ≥ ' + query.revenueMin + ' 万元', describeTableSort(query.sort, labels)]
  return '保留上次成功结果：' + filters.filter(Boolean).join(' · ') + '，第 ' + query.page + ' 页，共 ' + result.total + ' 家。'
})
function clearFilters() {
  apply({ ...conditions.value, district: undefined, title: undefined, revenueMin: undefined })
}
</script>

<template>
  <WorkspacePage title="企业综合查询">
    <DataTableCard toolbar-label="综合查询条件与显示列" :body-busy="loading">
      <template #toolbar>
        <div class="flex flex-wrap items-center gap-2">
            <PanoramaFilters :conditions="conditions" @apply="apply" />
            <TableColumnSettings :user="user" :order="order" :hidden="hidden" :labels="labels" :required-fields="['name']" @configure="configure" @select-user="selectUser" @reset="reset" />
            <Button size="sm" variant="outline" :disabled="!displayed || loading || exporting" @click="download"><FileDown aria-hidden="true" />{{ exporting ? '正在导出…' : '导出全部结果' }}</Button>
        </div>
        <ActiveFilterBar compact :items="chips" @remove="apply({ ...conditions, [$event]: undefined })" @clear="clearFilters" />
        <ActiveFilterBar compact aria-label="已应用排序" clear-label="清除排序" :items="sortChips" @remove="apply({ ...conditions, sorts: conditions.sorts.filter(s => s.field !== $event) })" @clear="apply({ ...conditions, sorts: [] })" />
      </template>
      <template #status>
        <TableFailureState v-if="exportFailed" :title="exporting ? '正在重新导出工作簿' : '工作簿导出失败'" compact
          description="查询结果和列顺序已保留。" retry-label="重新导出" pending-label="正在导出…" :pending="exporting" @retry="download" />
        <TableLoadingStatus kind="economic-indicators" :loading="loading" label="正在查询企业…" />
        <TableFailureState v-if="error" title="综合查询失败" :compact="!!displayed" :description="previousDescription" @retry="load" />
        <p v-if="displayed" class="border-b px-4 py-2 text-sm text-muted-foreground"><template v-if="!error">{{ displayed.query.year }} 年 · {{ displayed.query.basis }} · </template>命中 {{ displayed.result.total }} 家<span v-if="displayed.query.revenueMin !== undefined"> · 营收区间无法确定 {{ displayed.result.uncertain }} 家</span></p>
      </template>
      <div class="data-table-scroll max-sm:scroll-ps-28">
        <Table v-if="displayed?.result.rows.length" class="data-table w-max min-w-full">
          <TableHeader><TableRow><TableHead v-for="field in visible" :key="field" class="whitespace-nowrap" :class="field === 'name' && 'max-sm:sticky max-sm:inset-x-0 max-sm:z-(--z-sticky-head) max-sm:bg-surface-sunken'" :aria-sort="resultSorts.get(field)?.priority === 1 ? resultSorts.get(field)?.direction === 'asc' ? 'ascending' : 'descending' : undefined">
            <template v-if="field === 'titles'">{{ labels[field] }}</template>
            <Button v-else variant="ghost" size="sm" class="px-1" :aria-label="'按' + labels[field] + '排序'" @click="sortColumn(field)">
              {{ labels[field] }}<component :is="resultSorts.get(field)?.direction === 'asc' ? ArrowUp : resultSorts.has(field) ? ArrowDown : ArrowDownUp" class="size-3" aria-hidden="true" />
              <span v-if="resultSorts.size > 1 && resultSorts.has(field)">{{ resultSorts.get(field)?.priority }}</span>
            </Button>
          </TableHead></TableRow></TableHeader>
          <TableBody><TableRow v-for="row in displayed.result.rows" :key="row.id">
            <TableCell v-for="field in visible" :key="field" class="whitespace-nowrap"
              :class="field === 'name' && 'max-sm:sticky max-sm:inset-x-0 max-sm:z-(--z-sticky-cell) max-sm:border-r max-sm:bg-card'">
              <span v-if="field === 'name'" class="block max-sm:w-20 max-sm:wrap-anywhere max-sm:whitespace-normal">{{ row.name }}</span>
              <template v-else-if="field === 'uscc' || field === 'district'">{{ row[field] ?? '—' }}</template>
              <template v-else-if="field === 'titles'">
                <div v-if="row.titles.length" class="flex flex-wrap gap-1"><RosterTitleBadge v-for="title in row.titles" :key="title" :code="title" /></div>
                <span v-else>暂无</span>
              </template>
              <Button v-else-if="row.indicators[field]" size="sm" variant="link" class="h-auto px-0" :aria-label="row.name + '，' + labels[field] + '，查看出处'" @click="trace(row, field)">{{ displayRevenue(row.indicators[field]!) }}</Button>
              <span v-else>未提供</span>
            </TableCell>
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
