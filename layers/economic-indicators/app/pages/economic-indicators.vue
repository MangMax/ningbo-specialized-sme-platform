<script setup lang="ts">
import TableToolbar from '#core/app/components/TableToolbar.vue'
import { computed, onMounted, ref, watch } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Button } from '#core/app/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '#core/app/components/ui/empty'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import EconomicIndicatorScope from '../components/EconomicIndicatorScope.vue'
import EconomicIndicatorMaterials from '../components/EconomicIndicatorMaterials.vue'
import { displayRevenue, type AdoptedRevenue, type IndicatorScope } from '../../lib/contracts'

import { metricLabels } from '../../lib/metrics'

import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import TableSortRules from '#core/app/components/TableSortRules.vue'
import TableSortHeading from '#core/app/components/TableSortHeading.vue'
import TableActiveSorts from '#core/app/components/TableActiveSorts.vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import { ListOrdered } from '@lucide/vue'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import { describeTableSort, encodeTableSort, readTableSort, primaryAriaSort, toggleTableSort, type TableSort } from '#core/lib/table-sort'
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
const sorts = ref<TableSort<IndicatorColumn>[]>([])
const { user, order, hidden, visible, configure, selectUser, reset } = useTableColumns('economic-indicators', indicatorColumns, ['name', 'amount'])
const chips = computed(() => filterChips(filters.value))
const sortOpen = ref(false)
const draftSorts = ref<TableSort<IndicatorColumn>[]>([])
const sortFields = computed(() => indicatorColumns.filter(f => f !== 'amount' || filters.value.metric))
function editSort() {
  draftSorts.value = sorts.value.map(r => ({ ...r }))
  sortOpen.value = true
}
function applySort() {
  if (encodeTableSort(draftSorts.value) !== encodeTableSort(sorts.value)) sorts.value = draftSorts.value
  sortOpen.value = false
}
function applyFilters(next: IndicatorFilters) {
  if (!next.metric && sorts.value.some(r => r.field === 'amount')) sorts.value = sorts.value.filter(r => r.field !== 'amount')
  filters.value = next
}
const query = (page: number, limit: number) => ({ ...filters.value, sort: encodeTableSort(sorts.value), page, limit })
let attempt = 0
let requested = query(1, 25)
const displayed = ref<typeof requested>()
const displayedSorts = computed(() => readTableSort(displayed.value?.sort, indicatorColumns))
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
  applyFilters(next)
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
        <TableToolbar>
          <template #filter-trigger>
            <AdoptedIndicatorFilters :filters="filters" @apply="applyFilters" />
          </template>
          <template #sort>
            <Button size="sm" variant="outline" @click="editSort"><ListOrdered aria-hidden="true" />排序{{ sorts.length ? ' · ' + sorts.length : '' }}</Button>
          </template>
          <template #columns>
            <TableColumnSettings :user="user" :order="order" :hidden="hidden" :labels="columnLabels" :required-fields="['name','amount']" @configure="configure" @select-user="selectUser" @reset="reset" />
          </template>
          <template #actions>
            <Button as-child size="sm" variant="outline"><NuxtLink to="/indicator-workbook">Excel 批量录入</NuxtLink></Button>
            <Button size="sm" @click="selecting = true">管理指标材料</Button>
          </template>
        </TableToolbar>
        <ActiveFilterBar :items="chips" @remove="removeFilter" @clear="applyFilters({})" />
        <TableActiveSorts wrap v-model="sorts" :labels="columnLabels" />
      </template>
      <template #status><TableLoadingStatus kind="economic-indicators" :loading="loading" label="正在读取指标…" />
        <TableFailureState v-if="failed" title="指标读取失败" :compact="!!displayed" :description="priorDescription" @retry="load(requested)" /></template>
      <div class="data-table-scroll">
        <Empty v-if="!loading && !failed && !rows.length">
          <EmptyHeader><EmptyTitle>{{ chips.length ? '未找到匹配的已采用指标' : '暂无已采用指标' }}</EmptyTitle>
          <EmptyDescription>{{ chips.length ? '可清除条件，查看全部已采用指标。' : '通过“管理指标材料”选择企业和年度，查看旧源观察或录入材料。' }}</EmptyDescription></EmptyHeader>
          <EmptyContent v-if="chips.length"><Button variant="outline" size="sm" @click="applyFilters({})">清除筛选条件</Button></EmptyContent>
        </Empty>
        <Table v-if="rows.length" class="data-table hidden sm:table"><TableHeader><TableRow>
          <TableHead v-for="field in visible" :key="field" :aria-sort="primaryAriaSort(displayedSorts, field)">
            <TableSortHeading v-if="sortFields.includes(field)" :field="field" :label="columnLabels[field]" :rules="displayedSorts" @sort="sorts = toggleTableSort(sorts, field)" />
            <span v-else>{{ columnLabels[field] }}</span>
          </TableHead>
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
    <ModalDialog v-model:open="sortOpen" title="排序优先级">
      <p v-if="!filters.metric" class="mb-3 text-sm text-muted-foreground">选择单项指标后可按采用值排序。</p>
      <TableSortRules v-model="draftSorts" :fields="sortFields" :labels="columnLabels" />
      <template #footer><Button variant="outline" @click="sortOpen = false">取消</Button><Button @click="applySort">应用排序</Button></template>
    </ModalDialog>
    <EconomicIndicatorScope v-if="selecting" @close="selecting = false" @select="open" />
    <EconomicIndicatorMaterials v-if="detail" :scope="detail.scope" :name="detail.name" @close="detail = undefined" @adopted="refresh" />
  </WorkspacePage>
</template>
