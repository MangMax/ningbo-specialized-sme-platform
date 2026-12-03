<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Button } from '#core/app/components/ui/button'
import { Empty, EmptyTitle, EmptyDescription } from '#core/app/components/ui/empty'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import EconomicIndicatorScope from '../components/EconomicIndicatorScope.vue'
import EconomicIndicatorMaterials from '../components/EconomicIndicatorMaterials.vue'
import { displayRevenue, type AdoptedRevenue, type IndicatorScope } from '../../lib/contracts'

import { metricLabels } from '../../lib/metrics'

import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import TableSortSettings from '#core/app/components/TableSortSettings.vue'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import { describeTableSort, encodeTableSort, readTableSort, type TableSort } from '#core/lib/table-sort'
import { indicatorColumns, columnLabels, filterChips, type IndicatorFilters, type IndicatorColumn } from '../../lib/adopted-list'
import AdoptedIndicatorFilters from '../components/AdoptedIndicatorFilters.vue'

const selecting = ref(false)
const detail = ref<{ scope: IndicatorScope; name: string }>()
const rows = ref<AdoptedRevenue[]>([])
const loading = ref(true)
const failed = ref(false)
const page = ref(1)
const limit = ref(25)
const total = ref(0)
const filters = ref<IndicatorFilters>({})
const sorts = ref<TableSort[]>([])
const { user, order, hidden, visible, configure, selectUser, reset } = useTableColumns('economic-indicators', indicatorColumns, ['name', 'amount'])
const chips = computed(() => filterChips(filters.value))
const sortChips = computed(() => sorts.value.map((r, i) => ({ key: r.field, label: (i + 1) + '. ' + columnLabels[r.field as IndicatorColumn] + (r.direction === 'asc' ? '升序' : '降序') })))
const query = (page: number, limit: number) => ({ ...filters.value, sort: encodeTableSort(sorts.value), page, limit })
let attempt = 0
let requested = query(1, 25)
const displayed = ref<typeof requested>()
const displayedSorts = computed(() => new Map(readTableSort(displayed.value?.sort, indicatorColumns)
  .map((r, i) => [r.field, { text: String(i + 1) + (r.direction === 'asc' ? '↑' : '↓'), aria: r.direction === 'asc' ? 'ascending' as const : 'descending' as const }])))
const priorDescription = computed(() => {
  const q = displayed.value
  if (!q) return undefined
  return '保留上次成功结果：' + [...filterChips(q).map(c => c.label), describeTableSort(q.sort, columnLabels),
    '第 ' + q.page + ' 页，共 ' + total.value + ' 条'].join(' · ')
})
async function load(target: typeof requested) {
  requested = target
  const revision = ++attempt
  loading.value = true
  failed.value = false
  try {
    const response = await $fetch<{ rows: AdoptedRevenue[]; total: number }>('/api/economic-indicators/values', { query: target, retry: 0 })
    if (revision !== attempt) return
    rows.value = response.rows
    total.value = response.total
    page.value = target.page
    limit.value = target.limit
    displayed.value = target
  } catch { if (revision === attempt) failed.value = true }
  finally { if (revision === attempt) loading.value = false }
}
function refresh(nextPage = page.value, nextLimit = limit.value) {
  return load(query(nextPage, nextLimit))
}
watch([filters, sorts], () => refresh(1))
function removeFilter(key: string) {
  const next = { ...filters.value, [key]: undefined }
  if (key === 'metric') next.min = next.max = undefined
  filters.value = next
}
function toggleSort(field: IndicatorColumn) {
  sorts.value = sorts.value.some(r => r.field === field) ? sorts.value.map(r =>
    r.field === field ? { field, direction: r.direction === 'asc' ? 'desc' : 'asc' } : r) : [...sorts.value, { field, direction: 'asc' }]
}
function cell(row: AdoptedRevenue, field: IndicatorColumn) {
  return field === 'metric' ? metricLabels[row.metric] : field === 'amount' ? displayRevenue(row) : row[field]
}
function open(scope: IndicatorScope, name: string) {
  selecting.value = false
  detail.value = { scope: { metric: scope.metric, enterpriseId: scope.enterpriseId, year: scope.year, basis: scope.basis }, name }
}
onMounted(refresh)
</script>

<template>
  <WorkspacePage title="经济指标" description="查看企业各年度、各口径的已采用指标。">
    <DataTableCard :body-busy="loading" toolbar-label="年度指标操作">
      <template #toolbar>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-medium">年度指标</h2>
          <div class="flex flex-wrap gap-2"><AdoptedIndicatorFilters :filters="filters" @apply="filters = $event" />
            <TableSortSettings v-model="sorts" :labels="columnLabels" />
            <TableColumnSettings :user="user" :order="order" :hidden="hidden" :labels="columnLabels" :required-fields="['name','amount']" @configure="configure" @select-user="selectUser" @reset="reset" />
            <Button as-child size="sm" variant="outline"><NuxtLink to="/indicator-workbook">Excel 批量录入</NuxtLink></Button>
            <Button size="sm" @click="selecting = true">管理指标材料</Button>
          </div>
        </div>
        <ActiveFilterBar compact :items="chips" @remove="removeFilter" @clear="filters = {}" />
        <ActiveFilterBar compact aria-label="已应用排序" clear-label="清除排序" :items="sortChips" @remove="sorts = sorts.filter(r => r.field !== $event)" @clear="sorts = []" />
      </template>
      <template #status><TableLoadingStatus kind="economic-indicators" :loading="loading" label="正在读取指标…" />
        <TableFailureState v-if="failed" title="指标读取失败" :compact="!!displayed" :description="priorDescription" @retry="load(requested)" /></template>
      <div class="data-table-scroll">
        <Empty v-if="!loading && !failed && !rows.length"><EmptyTitle>{{ chips.length ? '未找到匹配的已采用指标' : '暂无已采用指标' }}</EmptyTitle>
          <EmptyDescription>{{ chips.length ? '调整筛选条件后重新查询。' : '选择企业并录入材料后，可指定采用值。' }}</EmptyDescription></Empty>
        <Table v-if="rows.length" class="data-table hidden sm:table"><TableHeader><TableRow>
          <TableHead v-for="field in visible" :key="field" :aria-sort="displayedSorts.get(field)?.aria"><button type="button" class="inline-flex items-center gap-1" @click="toggleSort(field)">{{ columnLabels[field] }}
            <span v-if="displayedSorts.has(field)" class="text-xs">{{ displayedSorts.get(field)?.text }}</span></button></TableHead>
        </TableRow></TableHeader>
          <TableBody><TableRow v-for="row in rows" :key="row.valueId"><TableCell v-for="field in visible" :key="field">
            <Button v-if="field === 'amount'" size="sm" variant="link" class="h-auto px-0" @click="open(row, row.name)" :aria-label="displayRevenue(row) + '，查看材料'">{{ displayRevenue(row) }}</Button>
            <template v-else>{{ cell(row, field) }}</template>
          </TableCell></TableRow></TableBody>
        </Table>
        <article v-for="row in rows" :key="row.valueId" class="space-y-1 border-b p-3 sm:hidden">
          <template v-for="field in visible" :key="field">
            <h3 v-if="field === 'name'" class="font-medium">{{ row.name }}</h3>
            <Button v-else-if="field === 'amount'" size="sm" variant="link" class="h-auto px-0" @click="open(row, row.name)" :aria-label="displayRevenue(row) + '，查看材料'">{{ displayRevenue(row) }}</Button>
            <p v-else class="text-sm text-muted-foreground">{{ columnLabels[field] }} · {{ cell(row, field) }}</p>
          </template>
        </article>
      </div>
      <template #footer><TablePagination v-if="total" in-card unit="条" :page="page" :total="total" :page-size="limit" :max-page-size="100" :loading="loading" @update:page="refresh($event)" @update:page-size="refresh(1, $event)" /></template>
    </DataTableCard>
    <EconomicIndicatorScope v-if="selecting" @close="selecting = false" @select="open" />
    <EconomicIndicatorMaterials v-if="detail" :scope="detail.scope" :name="detail.name" @close="detail = undefined" @adopted="refresh" />
  </WorkspacePage>
</template>
