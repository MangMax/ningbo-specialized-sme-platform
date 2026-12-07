<script setup lang="ts">
import { toggleTableSort } from '#core/lib/table-sort'
import { useQuery } from '@pinia/colada'
import { ArrowDown, ArrowDownUp, ArrowUp, Search } from '@lucide/vue'
import EnterpriseLibraryFiltersPanel from '#core/app/components/enterprise-library/EnterpriseLibraryFilters.vue'
import { computed, ref, shallowRef, watch } from 'vue'
import EnterpriseSourceSheet from '#core/app/components/enterprise-library/EnterpriseSourceSheet.vue'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import { Button } from '#core/app/components/ui/button'
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '#core/app/components/ui/empty'
import { Input } from '#core/app/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import { captureQueryRequest, useRetainedQuerySnapshot } from '#core/app/composables/useRetainedQuerySnapshot'
import { normalizeReviewedUscc } from '#core/lib/enterprise-uscc'
import type { DictionaryEntry } from '#core/lib/dictionaries'
import {
  enterpriseLibraryColumnLabels, enterpriseLibrarySortFields,
  type EnterpriseLibraryDetails, type EnterpriseLibraryFilters, type EnterpriseLibraryResult,
  type EnterpriseLibraryRow, type EnterpriseLibrarySort, type EnterpriseLibrarySortField,
} from '#core/lib/core/enterprise-library'

useHead({ title: '企业基础库' })

const apiGet = $fetch as unknown as <T>(path: string, options?: { query: Record<string, unknown> }) => Promise<T>
const endpoint = '/api/core/enterprises'
const draft = ref('')
const filters = ref<EnterpriseLibraryFilters>({})
const sorts = ref<EnterpriseLibrarySort[]>([])
const pageSize = ref(25)
const page = ref(1)
const route = useRoute()
watch(() => route.query, query => {
  const next: EnterpriseLibraryFilters = {}
  for (const key of ['name', 'uscc', 'registeredAddress', 'operatingAddress', 'districtCode', 'townshipCode', 'industryCode', 'industryDivisionCode'] as const) {
    const value = query[key]
    if (typeof value === 'string' && value.trim()) next[key] = value.trim()
  }
  const sourceId = Number(query.sourceId)
  if (Number.isSafeInteger(sourceId) && sourceId > 0) next.sourceId = sourceId
  if (query.includeRemoved === 'true') next.includeRemoved = true
  applyFilters(next, sorts.value)
}, { immediate: true })
const { user, order, hidden, visible, configure, reset: resetColumns, selectUser } =
  useTableColumns('enterprise-library', enterpriseLibrarySortFields, ['name'])
const scroller = useTemplateRef('enterprise-table')
const selected = shallowRef<EnterpriseLibraryRow | null>(null)
let sourceTrigger: HTMLElement | null = null

const { data: regions, error: regionsError, refetch: retryRegions } = useQuery({
  key: ['enterprise-library', 'districts'],
  query: () => apiGet<DictionaryEntry[]>('/api/core/dictionaries/regions'),
})
const { data: industries, error: industriesError, refetch: retryIndustries } = useQuery({
  key: ['enterprise-library', 'industries'],
  query: () => apiGet<DictionaryEntry[]>('/api/core/dictionaries/industries'),
})
const params = computed(() => ({
  ...Object.fromEntries(Object.entries(filters.value).filter(([, value]) => value !== undefined)) as EnterpriseLibraryFilters,
  sorts: sorts.value,
  page: page.value,
  pageSize: pageSize.value,
}))
type Params = typeof params.value
const active = computed(() => captureQueryRequest(endpoint, params.value))
const { data, isLoading, error, refetch } = useQuery({
  key: () => ['enterprise-library', 'results', params.value],
  query: async ({ entry }) => {
    const request = captureQueryRequest(endpoint, entry.key[2] as Params)
    const { pageSize: limit, sorts, ...filters } = request.params
    const order = sorts.length ? { sort: sorts.map(rule => rule.field), direction: sorts.map(rule => rule.direction) } : {}
    const result = await apiGet<EnterpriseLibraryResult>(endpoint, { query: { ...filters, ...order, limit } })
    return { ...result, request }
  },
  placeholderData: previous => previous,
})
const { displayed, hasCurrentSnapshot, isShowingPrevious, paginationDisabled } = useRetainedQuerySnapshot(data, isLoading, error, active)
const rows = computed(() => displayed.value?.rows ?? [])
const regionLabels = computed(() => new Map((regions.value ?? []).map(item => [item.code, item.name])))
const industryLabels = computed(() => new Map((industries.value ?? []).map(item => [item.code, item.name])))
const filterLabels = {
  sourceId: '来源编号',
  includeRemoved: '含已移除企业',
  name: enterpriseLibraryColumnLabels.name,
  uscc: '信用代码',
  districtCode: '区划',
  industryDivisionCode: '行业',
  registeredAddress: enterpriseLibraryColumnLabels.registeredAddress,
  operatingAddress: enterpriseLibraryColumnLabels.operatingAddress,
} satisfies Partial<Record<keyof EnterpriseLibraryFilters, string>>
function chipsFor(applied: EnterpriseLibraryFilters) {
  return (Object.keys(filterLabels) as (keyof typeof filterLabels)[]).flatMap(key => {
    const selection = key === 'districtCode'
      ? [applied.districtCode, applied.townshipCode].map(code => code && (regionLabels.value.get(code) ?? code))
      : key === 'industryDivisionCode'
        ? [applied.industryDivisionCode, applied.industryCode].map(code => code && (industryLabels.value.get(code) ?? code))
        : [key === 'includeRemoved' && applied.includeRemoved ? '是' : applied[key]]
    const value = selection.filter(Boolean).join(' / ')
    return value ? [{ key, label: `${filterLabels[key]}：${value}` }] : []
  })
}
const filterChips = computed(() => chipsFor(filters.value))
const columnWidths = {
  name: 192, uscc: 160, district: 80, township: 112,
  industry: 128, registeredAddress: 136, operatingAddress: 136,
} satisfies Record<EnterpriseLibrarySortField, number>
const minWidth = computed(() => visible.value.reduce((sum, key) => sum + columnWidths[key], 0))
const rowFields = {
  uscc: 'uscc', district: 'districtName', township: 'townshipName', industry: 'industryName',
  registeredAddress: 'registeredAddress', operatingAddress: 'operatingAddress',
} as const
const displayedSorts = computed<readonly EnterpriseLibrarySort[]>(() => displayed.value?.request.params.sorts ?? [])
const primarySort = computed(() => displayedSorts.value[0])
const directionsByField = computed(() => new Map(displayedSorts.value.map(({ field, direction }) => [field, direction])))
const sortLabel = (rule: EnterpriseLibrarySort) =>
  `${enterpriseLibraryColumnLabels[rule.field]}${rule.direction === 'asc' ? '升序' : '降序'}`
const sortChips = computed(() => sorts.value.map((rule, index) => ({
  key: rule.field, label: `${index + 1}. ${sortLabel(rule)}`, removeLabel: `移除排序：${sortLabel(rule)}`,
})))
const previousDescription = computed(() => {
  const result = displayed.value
  if (!result) return undefined
  const conditions = chipsFor(result.request.params).map(chip => chip.label).join('、') || '全部企业'
  const order = result.request.params.sorts.map(sortLabel).join('、') || '默认顺序'
  const targetConditions = chipsFor(active.value.params).map(chip => chip.label).join('、') || '全部企业'
  const targetOrder = active.value.params.sorts.map(sortLabel).join('、') || '默认顺序'
  const targetParts: string[] = []
  if (targetConditions !== conditions) targetParts.push(targetConditions)
  if (targetOrder !== order) targetParts.push(targetOrder)
  if (active.value.page !== result.page) targetParts.push(`第 ${active.value.page} 页`)
  const targetClause = targetParts.length ? `；本次请求为${targetParts.join('，')}` : ''
  return `保留上次成功结果（${conditions}，${order}，第 ${result.page} 页，共 ${result.total} 家）${targetClause}。`
})
const resultLabel = computed(() => {
  if (!hasCurrentSnapshot.value || !displayed.value) return ''
  const order = displayedSorts.value.map(sortLabel).join('，然后按')
  return `${order ? '按' + order + '，' : ''}共 ${displayed.value.total} 家企业`
})

watch(() => displayed.value?.request.key, () => { scroller.value?.scrollTo({ top: 0 }) }, { flush: 'post' })

/**
 * 在企业库按企业名称或完整的统一社会信用代码查询，并在当前页面显示结果。
 * @tool readonly
 */
function applySearch() {
  const text = draft.value.trim()
  const code = normalizeReviewedUscc(text)
  const isCreditCode = /^[A-Z0-9]{18}$/.test(code)
  filters.value = { ...filters.value, name: isCreditCode ? undefined : text || undefined, uscc: isCreditCode ? code : undefined }
  page.value = 1
}

function removeFilter(key: keyof EnterpriseLibraryFilters) {
  const next = { ...filters.value, [key]: undefined }
  if (key === 'districtCode') next.townshipCode = undefined
  if (key === 'industryDivisionCode') next.industryCode = undefined
  applyFilters(next, sorts.value)
}

function applyFilters(next: EnterpriseLibraryFilters, nextSorts: EnterpriseLibrarySort[]) {
  filters.value = next
  sorts.value = nextSorts
  draft.value = next.name ?? next.uscc ?? ''
  page.value = 1
}

function reset() {
  applyFilters({}, sorts.value)
}

function sortColumn(field: EnterpriseLibrarySortField) {
  sorts.value = toggleTableSort(sorts.value, field)
  page.value = 1
}

function removeSort(field: EnterpriseLibrarySortField) {
  sorts.value = sorts.value.filter(rule => rule.field !== field)
  page.value = 1
}

function clearSort() {
  sorts.value = []
  page.value = 1
}

function resize(size: number) {
  pageSize.value = size
  page.value = 1
}
function openSource(row: EnterpriseLibraryRow, event: MouseEvent) {
  sourceTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  selected.value = row
}
function updateDetails(details: EnterpriseLibraryDetails) {
  if (selected.value?.id === details.id) selected.value = details
  void refetch()
}

function restoreSourceFocus() {
  if (sourceTrigger?.isConnected) sourceTrigger.focus()
  else document.getElementById('enterprise-library-search')?.focus()
  sourceTrigger = null
}
</script>

<template>
  <WorkspacePage title="企业基础库">
    <DataTableCard
      toolbar-label="企业列表筛选与操作"
      toolbar-class="@container/enterprise-filters flex flex-col gap-1.5 px-2 py-2 sm:gap-2 sm:px-4"
      :body-busy="isLoading"
    >
      <template #toolbar>
        <EnterpriseLibraryFiltersPanel
          :filters="filters" :sorts="sorts" :regions="regions" :industries="industries"
          :regions-error="regionsError" :industries-error="industriesError"
          @apply="applyFilters" @retry-regions="retryRegions()" @retry-industries="retryIndustries()"
        >
          <template #quick-search>
            <form aria-label="快速查询企业" class="flex min-w-0 flex-1 items-center gap-2 @min-[36rem]/enterprise-filters:max-w-96" @submit.prevent="applySearch">
              <Input id="enterprise-library-search" v-model="draft" size="sm" maxlength="500" class="min-w-0" aria-label="企业名称或统一社会信用代码" placeholder="企业名称或完整信用代码" />
              <Button type="submit" size="sm" aria-label="查询" title="查询"><Search class="size-4" aria-hidden="true" /><span class="hidden sm:inline">查询</span></Button>
            </form>
          </template>
          <template #columns>
            <TableColumnSettings :user="user" :order="order" :hidden="hidden" :labels="enterpriseLibraryColumnLabels"
              :required-fields="['name']" @select-user="selectUser" @configure="configure" @reset="resetColumns" />
          </template>
        </EnterpriseLibraryFiltersPanel>
        <ActiveFilterBar compact :items="filterChips" :show-clear-min="2" @remove="key => removeFilter(key as keyof EnterpriseLibraryFilters)" @clear="reset" />
        <ActiveFilterBar compact :items="sortChips" aria-label="已应用的排序" clear-label="清除排序" :show-clear-min="2"
          @remove="key => removeSort(key as EnterpriseLibrarySortField)" @clear="clearSort" />
      </template>

      <template #status>
        <TableLoadingStatus kind="ledger" :loading="isLoading" :label="isShowingPrevious ? '正在更新企业列表…' : '正在加载企业…'" />
      </template>

      <p role="status" class="sr-only">{{ resultLabel }}</p>
      <TableFailureState
        v-if="error" title="企业列表暂时无法加载" :error="error"
        :compact="Boolean(rows.length)" :pending="isLoading" :description="previousDescription" @retry="refetch()"
      />
      <div
        v-if="rows.length" ref="enterprise-table" role="region" aria-label="企业列表" tabindex="0"
        class="data-table-scroll @container focus-visible:outline-ring focus-visible:outline-2 focus-visible:-outline-offset-2"
      >
        <Table class="data-table table-fixed" :style="{ minWidth: minWidth + 'px' }">
          <caption class="sr-only">企业基础库列表</caption>
          <TableHeader>
            <TableRow>
              <TableHead
                v-for="field in visible" :key="field"
                scope="col" class="px-0!" :style="{ width: columnWidths[field] + 'px' }"
                :aria-sort="primarySort?.field === field ? primarySort.direction === 'desc' ? 'descending' : 'ascending' : undefined"
              >
                <Button type="button" variant="ghost" class="h-9 w-full justify-start gap-1 rounded-none px-3 text-table"
                  @click="sortColumn(field)">
                  {{ enterpriseLibraryColumnLabels[field] }}
                  <component
                    :is="directionsByField.has(field) ? directionsByField.get(field) === 'desc' ? ArrowDown : ArrowUp : ArrowDownUp"
                    aria-hidden="true" class="size-3.5 shrink-0" :class="!directionsByField.has(field) && 'text-muted-foreground'"
                  />
                  <span v-if="displayedSorts.length > 1 && directionsByField.has(field)" class="text-xs tabular-nums">
                    {{ displayedSorts.findIndex(rule => rule.field === field) + 1 }}
                  </span>
                </Button>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="row in rows" :key="row.id">
              <template v-for="field in visible" :key="field">
                <th v-if="field === 'name'" scope="row" class="px-3 py-2.5 text-left align-middle font-medium whitespace-normal">
                  <Button variant="link" size="xs"
                    type="button"
                    class="h-auto max-w-full justify-start px-0 text-left text-foreground whitespace-normal wrap-anywhere hover:text-primary"
                    :aria-label="`查看资料：${row.name}`"
                    @click="openSource(row, $event)"
                  >
                    {{ row.name }}
                  </Button>
                  <span v-if="(visible.includes('uscc') && row.uscc) || (visible.includes('district') && row.districtName)" class="text-muted-foreground mt-0.5 flex flex-wrap gap-x-2 text-table font-normal @min-[48rem]:hidden">
                    <span v-if="visible.includes('uscc') && row.uscc" class="tabular-nums">{{ row.uscc }}</span>
                    <span v-if="visible.includes('district') && row.districtName">{{ row.districtName }}</span>
                  </span>
                </th>
                <TableCell v-else class="wrap-anywhere whitespace-pre-line" :class="{ 'tabular-nums': field === 'uscc' }">
                  {{ row[rowFields[field]] ?? '—' }}
                </TableCell>
              </template>
            </TableRow>
          </TableBody>
        </Table>
      </div>
      <Empty v-else-if="hasCurrentSnapshot && !isLoading && !error" class="min-h-44 gap-4 border-0">
        <EmptyHeader><EmptyTitle>{{ filterChips.length ? '未找到符合条件的企业' : '基础库暂无企业' }}</EmptyTitle></EmptyHeader>
        <EmptyContent v-if="filterChips.length">
          <Button variant="outline" @click="reset">清除筛选</Button>
        </EmptyContent>
      </Empty>
      <div v-else-if="isLoading && !error" class="h-36" />

      <template #footer>
        <TablePagination
          v-if="displayed && displayed.total > 0" in-card
          :page="displayed.page" :page-size="displayed.request.pageSize" :total="displayed.total"
          :loading="paginationDisabled" :max-page-size="100" unit="家"
          @update:page="page = $event" @update:page-size="resize"
        />
      </template>
    </DataTableCard>
    <EnterpriseSourceSheet :enterprise="selected" :regions="regions" @saved="updateDetails" @close="selected = null" @restore-focus="restoreSourceFocus" />
  </WorkspacePage>
</template>
