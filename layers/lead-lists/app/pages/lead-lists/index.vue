<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useQuery, useQueryCache } from '@pinia/colada'
import { ArrowLeft, Check, Download, FileStack, FileText, Minus, Plus } from '@lucide/vue'
import EnterpriseBatchSupplementDrawer from '#core/app/components/enterprise-library/EnterpriseBatchSupplementDrawer.vue'
import { describeFetchError } from '#core/lib/file-content-status'
import type { BatchSupplementDecision, BatchSupplementRowInput } from '#core/lib/core/enterprise-batch-supplement'
import { captureQueryRequest, useRetainedQuerySnapshot } from '#core/app/composables/useRetainedQuerySnapshot'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import SingleSelectFilter from '#core/app/components/SingleSelectFilter.vue'
import { matchingLeadRows } from '../../../lib/row-identity'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import { Button } from '#core/app/components/ui/button'
import { Checkbox } from '#core/app/components/ui/checkbox'
import { Badge } from '#core/app/components/ui/badge'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '#core/app/components/ui/empty'
import { Popover, PopoverContent, PopoverTrigger } from '#core/app/components/ui/popover'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import type { LeadCatalog, LeadRow, LeadVersionDetail } from '../../../lib/contracts'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import { encodeSort, parseSort, rowFields, rowLabels, rowSortFields, toggleSort, type SortRule } from '../../../lib/table-sort'
import TableActiveSorts from '#core/app/components/TableActiveSorts.vue'
import LeadSortSettings from '../../components/LeadSortSettings.vue'
import TableSortHeading from '#core/app/components/TableSortHeading.vue'
import LeadListRegistration from '../../components/LeadListRegistration.vue'
import LeadListCatalog from '../../components/LeadListCatalog.vue'
import LeadListExport from '../../components/LeadListExport.vue'

const route = useRoute()
const router = useRouter()
const registration = ref(false)
const queryCache = useQueryCache()
const batchLimit = 200
const selection = ref(new Map<number, LeadRow>())
const appending = ref(false)
const selecting = ref(false)
const selectionError = ref('')
const reviewing = ref<{ rows: BatchSupplementRowInput[]; versionId: number } | null>(null)
const submitting = ref(false)
const submitError = ref('')
const catalog = useQuery({
  key: () => ['lead-lists', 'versions'],
  query: () => $fetch<LeadCatalog>('/api/lead-lists/versions'), placeholderData: previous => previous,
})
const activeVersion = computed(() => {
  const raw = route.query.version
  return typeof raw === 'string' && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined
})
const catalogDestination = computed(() => ({ query: { ...route.query, version: undefined, exportJob: undefined } }))
const detailHeader = useTemplateRef('detail-header')
watch(activeVersion, () => {
  selection.value.clear()
  appending.value = false
  selectionError.value = ''
  clearFilters()
  sorts.value = []
  page.value = 1
  reviewing.value = null
})
watch(activeVersion, id => {
  if (id) detailHeader.value?.focus({ preventScroll: true })
}, { flush: 'post' })
type RowField = typeof rowFields[number]
type RowSortField = typeof rowSortFields[number]
const sorts = ref<SortRule<RowSortField>[]>([])
const { user, order, hidden, visible, configure, reset, selectUser } = useTableColumns<RowField>('lead-version-rows', rowFields, ['name'])
const page = ref(1)
const pageSize = ref(25)
const sourceFilter = ref('all')
const linkedFilter = ref('all')
const linkedOptions = [{ value: 'linked', label: '已关联' }, { value: 'unlinked', label: '未关联' }]
function clearFilters() {
  sourceFilter.value = linkedFilter.value = 'all'
}
watch([sourceFilter, linkedFilter, pageSize, sorts], () => { page.value = 1 }, { flush: 'sync' })
const detailParams = computed(() => ({
  page: page.value, pageSize: pageSize.value, linked: linkedFilter.value,
  ...(sorts.value.length ? { sort: encodeSort(sorts.value) } : {}),
  sourceId: sourceFilter.value === 'all' ? undefined : Number(sourceFilter.value),
}))
type DetailParams = typeof detailParams.value
const activeRequest = computed(() => captureQueryRequest(`lead-version-${activeVersion.value}`, detailParams.value))
type DetailResult = LeadVersionDetail & { request: typeof activeRequest.value }
const detail = useQuery<DetailResult>({
  key: () => ['lead-lists', 'detail', activeVersion.value ?? 0, detailParams.value],
  query: async ({ entry }) => {
    const id = Number(entry.key[2])
    const request = captureQueryRequest(`lead-version-${id}`, entry.key[3] as DetailParams)
    const result: LeadVersionDetail = await $fetch<LeadVersionDetail>(`/api/lead-lists/versions/${id}`, { query: request.params })
    return { ...result, request }
  },
  enabled: () => Boolean(activeVersion.value),
})
const { displayed: snapshot, hasCurrentSnapshot, paginationDisabled, failureDescription } = useRetainedQuerySnapshot<DetailParams, DetailResult>(
  detail.data, detail.isLoading, detail.error, activeRequest)
const displayed = computed<DetailResult | undefined>(() => snapshot.value)
const identities = useQuery({
  key: () => ['lead-lists', 'identities', activeVersion.value ?? 0],
  query: ({ entry }) => $fetch<[string, number][]>(`/api/lead-lists/versions/${entry.key[2]}/identities`),
  enabled: () => Boolean(activeVersion.value),
})
const displayedSorts = computed(() => parseSort(displayed.value?.request.params.sort ?? '', rowSortFields) ?? [])
const applicableField = (field: RowField) => field !== 'source' || (displayed.value?.sourceCount ?? 0) > 1
const rowColumns = computed(() => visible.value.filter(applicableField))
const settingsOrder = computed(() => order.value.filter(applicableField))
const settingsHidden = computed(() => hidden.value.filter(applicableField))
function configureRows(nextOrder: RowField[], nextHidden: RowField[]) {
  let index = 0
  configure(order.value.map(field => applicableField(field) ? nextOrder[index++]! : field),
    [...hidden.value.filter(field => !applicableField(field)), ...nextHidden])
}
function resetRowColumns() {
  if (applicableField('source')) reset()
  else configureRows(rowFields.filter(applicableField), [])
}
const retainedDescription = computed(() => {
  const result = displayed.value
  if (!result || hasCurrentSnapshot.value) return failureDescription.value
  const { sourceId, linked } = result.request.params
  const source = result.sources.find(item => item.id === sourceId)
  const status = linkedOptions.find(item => item.value === linked)?.label ?? '全部关联状态'
  const order = displayedSorts.value.map(rule => rowLabels[rule.field] + (rule.direction === 'asc' ? '升序' : '降序')).join('、') || '原件、原行号'
  return `仍显示「${result.series}」上次读取的第 ${result.page} 页，共 ${result.total} 行。原件：${source?.sourceLabel ?? source?.fileName ?? '全部'}；${status}；排序：${order}。`
})
const identityCounts = computed(() => new Map(identities.data.value))
const sourceNames = computed(() => new Map(displayed.value?.sources.map(s => [s.id, s.sourceLabel ?? s.fileName])))
const sourceSelectOptions = computed(() => (displayed.value?.sources ?? []).map(s => ({
  value: String(s.id),
  label: `${s.sourceLabel || s.fileName}（${s.linkedRowCount}/${s.rowCount}）`,
})))
const activeSource = computed(() => {
  if (sourceFilter.value === 'all') return undefined
  return displayed.value?.sources.find(s => s.id === Number(sourceFilter.value))
})
const singleSource = computed(() => displayed.value?.sources.length === 1 ? displayed.value.sources[0] : undefined)
const activeFilters = computed(() => [
  ...(sourceFilter.value === 'all' ? [] : [{ key: 'source', label: '原件：' + sourceNames.value.get(Number(sourceFilter.value)) }]),
  ...(linkedFilter.value === 'all' ? [] : [{ key: 'linked', label: '关联状态：' + linkedOptions.find(o => o.value === linkedFilter.value)?.label }]),
])
const hasActiveFilters = computed(() => activeFilters.value.length > 0)
const tableScroll = useTemplateRef('lead-rows')
const visibleRows = computed(() => displayed.value?.rows ?? [])
watch(displayed, result => {
  tableScroll.value?.scrollTo({ top: 0 })
  if (!result || !hasCurrentSnapshot.value) return
  page.value = result.page
  for (const row of result.rows) if (row.enterpriseId !== null) selection.value.delete(row.id)
})
const showingActive = computed(() => hasCurrentSnapshot.value && displayed.value?.id === activeVersion.value)
const canSupplement = computed(() => showingActive.value && !detail.isLoading.value && !detail.error.value && !submitting.value && !selecting.value)
const unlinkedCount = computed(() => (displayed.value?.rowCount ?? 0) - (displayed.value?.linkedRowCount ?? 0))
const selectedRows = computed(() => [...selection.value.values()])
const unlinkedOnPage = computed(() => visibleRows.value.filter(row => row.enterpriseId === null))
const pageSelection = computed(() => {
  const count = unlinkedOnPage.value.filter(row => selection.value.has(row.id)).length
  if (!count) return false
  return count === unlinkedOnPage.value.length ? true : 'indeterminate'
})
function selectRows(rows: LeadRow[], checked: boolean) {
  for (const row of rows) {
    if (!checked) selection.value.delete(row.id)
    else if (selection.value.size < batchLimit) selection.value.set(row.id, row)
  }
}
async function selectVersion() {
  const id = activeVersion.value
  selecting.value = true
  selectionError.value = ''
  try {
    const result = await $fetch<LeadVersionDetail>(`/api/lead-lists/versions/${id}`, { query: { linked: 'unlinked', page: 1, pageSize: batchLimit } })
    if (activeVersion.value === id) selection.value = new Map(result.rows.map(row => [row.id, row]))
  } catch (cause) {
    if (activeVersion.value === id) selectionError.value = describeFetchError(cause, '读取未关联行失败，请重试。')
  } finally { selecting.value = false }
}
function appended() {
  void queryCache.invalidateQueries({ key: ['lead-lists', 'detail', activeVersion.value!] })
  void identities.refetch()
  void catalog.refetch()
}

function openSupplement(rows: LeadRow[]) {
  if (!canSupplement.value || !activeVersion.value || !rows.length) return
  submitError.value = ''
  reviewing.value = {
    versionId: activeVersion.value,
    rows: rows.map(({ id, sourceId, rowNumber, name, uscc, district, note }) => ({
      key: String(id), label: `${(displayed.value?.sourceCount ?? 0) > 1 ? sourceNames.value.get(sourceId) + ' · ' : ''}第 ${rowNumber} 行 · ${name}`, name, uscc, district, note,
    })),
  }
}

const sourceLabels = computed(() => new Map(catalog.data.value?.channels.map(item => [item.code, item.name])))
const listTypeLabels = computed(() => new Map(catalog.data.value?.listTypes.map(item => [item.code, item.name])))

function navigate(id: number) {
  if (Number.isSafeInteger(id) && id > 0) void router.push({ query: { ...route.query, version: String(id), exportJob: undefined } })
}
function registered(id: number) {
  navigate(id)
  void catalog.refetch()
}
const supplementErrors: Record<string, string> = {
  existing_subject: '该企业已在基础库，请使用「手动查询企业」选择关联企业。',
  enterprise_changed: '企业资料已变更，请重新查询后再提交。',
  uscc_taken: '该信用代码已由另一家企业使用，请核对后重试。',
  identity_conflict: '该企业名称已由另一家企业使用，请核对后重试。',
}

async function supplement(decisions: BatchSupplementDecision[]) {
  const review = reviewing.value
  if (!review || submitting.value || review.versionId !== activeVersion.value) return
  submitting.value = true
  submitError.value = ''
  try {
    const payload = decisions.map(({ key, ...decision }) => ({ ...decision, rowId: Number(key) }))
    const result = await $fetch<{ rows: { rowId: number; enterpriseId: number }[] }>(
      `/api/lead-lists/versions/${review.versionId}/supplement`, {
        method: 'POST', headers: { 'X-Lead-List-Browser': '1' },
        body: { decisions: payload },
      },
    )
    void queryCache.invalidateQueries({ key: ['enterprise-library', 'results'] })
    for (const id of new Set(result.rows.map(row => row.enterpriseId))) {
      void queryCache.invalidateQueries({ key: ['enterprise-library', 'sources', id] })
      void queryCache.invalidateQueries({ key: ['enterprise-library', 'details', id] })
    }

    if (reviewing.value === review) reviewing.value = null
    if (activeVersion.value === review.versionId) for (const row of result.rows) selection.value.delete(row.rowId)
    void queryCache.invalidateQueries({ key: ['lead-lists', 'detail', review.versionId] })
    void catalog.refetch()
  } catch (cause) {
    if (reviewing.value === review) {
      const code = (cause as { data?: { data?: { code?: string } } })?.data?.data?.code
      submitError.value = (code && supplementErrors[code]) || describeFetchError(cause, '补充失败，请重试。')
    }
  } finally {
    submitting.value = false
  }
}
useHead({ title: '线索名单' })
</script>

<template>
  <WorkspacePage title="线索名单">
    <LeadListRegistration v-if="catalog.data.value" v-model:open="registration" :catalog="catalog.data.value" @registered="registered" />
    <LeadListCatalog
      v-show="!activeVersion"
      :catalog="catalog.data.value" :loading="catalog.isLoading.value" :failed="Boolean(catalog.error.value)"
      @register="registration = true" @retry="catalog.refetch()"
    />
    <DataTableCard v-if="activeVersion" filter-scroll toolbar-label="名单版本工具栏"
      toolbar-class="gap-1.5 max-sm:max-h-[36dvh] max-sm:p-2 sm:max-h-none sm:overflow-visible sm:gap-2">
      <template #status>
        <TableLoadingStatus kind="ledger" :loading="detail.isLoading.value" label="正在读取名单…" />
      </template>

      <template #toolbar>
        <div ref="detail-header" tabindex="-1" class="flex min-w-0 flex-col gap-2 outline-none sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-x-4">
          <div class="flex min-w-0 flex-1 flex-col items-start gap-1.5 sm:flex-row sm:items-start sm:gap-2.5">
            <div class="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto">
              <Button as-child variant="ghost" size="sm" class="-ml-2 h-7 shrink-0 px-2 text-muted-foreground hover:text-foreground sm:h-8">
                <NuxtLink :to="catalogDestination" replace><ArrowLeft aria-hidden="true" />返回名单目录</NuxtLink>
              </Button>
              <div v-if="displayed" class="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 sm:hidden">
                <Popover v-if="displayed.sourceCount > 1">
                  <PopoverTrigger as-child>
                    <Button variant="outline" size="sm" class="h-7 px-2 text-xs">
                      <FileStack aria-hidden="true" />原件（{{ displayed.sourceCount }}）
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" class="w-80 p-0">
                    <div class="border-b px-3.5 py-2">
                      <p class="text-sm font-medium">本期原件（{{ displayed.sourceCount }} 份）</p>
                    </div>
                    <ul class="max-h-80 divide-y overflow-y-auto overscroll-contain">
                      <li v-for="source in displayed.sources" :key="source.id" class="flex items-start justify-between gap-2 px-3.5 py-2 text-xs">
                        <div class="min-w-0 flex-1 space-y-0.5">
                          <p class="wrap-anywhere text-sm font-medium text-foreground">
                            {{ source.sourceLabel || source.fileName }}
                          </p>
                          <p v-if="source.sourceLabel" class="wrap-anywhere text-muted-foreground">{{ source.fileName }}</p>
                          <p class="text-muted-foreground tabular-nums">
                            实收 {{ source.acquiredOn }} · 已关联 {{ source.linkedRowCount }}/{{ source.rowCount }}
                          </p>
                        </div>
                        <Button v-if="source.fileAvailable" variant="ghost" size="sm" class="h-7 shrink-0 px-2 text-primary" as-child>
                          <a :href="`/api/lead-lists/versions/${displayed.id}/sources/${source.id}/download`" :aria-label="`下载${source.fileName}`" download>
                            <Download class="size-3.5" aria-hidden="true" />下载
                          </a>
                        </Button>
                        <Badge v-else variant="quiet" class="shrink-0">已移出</Badge>
                      </li>
                    </ul>
                  </PopoverContent>
                </Popover>
                <LeadListExport :key="`m-${displayed.id}`" :version-id="displayed.id" :secondary-download="Boolean(selectedRows.length)" :disabled="!showingActive || Boolean(detail.error.value)" />
              </div>
            </div>
            <div v-if="displayed" class="min-w-0 flex-1 space-y-0.5 sm:border-l sm:pl-3">
              <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h2 class="wrap-anywhere text-base leading-snug font-semibold tracking-tight">{{ displayed.series }}</h2>
                <span class="text-xs text-muted-foreground tabular-nums">{{ displayed.acquiredOn }}</span>
              </div>
              <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span>类型 {{ listTypeLabels.get(displayed.listType) ?? displayed.listType }}</span>
                <span aria-hidden="true">·</span>
                <span>来源 {{ sourceLabels.get(displayed.channel) ?? displayed.channel }}</span>
                <span aria-hidden="true">·</span>
                <span class="tabular-nums">已关联 <strong class="font-medium text-foreground">{{ displayed.linkedRowCount }}</strong>/{{ displayed.rowCount }} 行</span>
                <template v-if="singleSource">
                  <span aria-hidden="true">·</span>
                  <a
                    v-if="singleSource.fileAvailable"
                    :href="`/api/lead-lists/versions/${displayed.id}/sources/${singleSource.id}/download`"
                    :aria-label="`下载${singleSource.fileName}`"
                    download
                    class="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
                  ><FileText class="size-3.5 shrink-0" aria-hidden="true" /><span class="wrap-anywhere">{{ singleSource.fileName }}</span></a>
                  <span v-else>原文件已移出</span>
                </template>
              </div>
            </div>
          </div>

          <div v-if="displayed" class="hidden shrink-0 flex-wrap items-center gap-2 sm:flex">
            <Popover v-if="displayed.sourceCount > 1">
              <PopoverTrigger as-child>
                <Button variant="outline" size="sm">
                  <FileStack aria-hidden="true" />原件明细（{{ displayed.sourceCount }}）
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" class="w-96 p-0">
                <div class="border-b px-3.5 py-2">
                  <p class="text-sm font-medium">本期原件（{{ displayed.sourceCount }} 份）</p>
                </div>
                <ul class="max-h-80 divide-y overflow-y-auto overscroll-contain">
                  <li v-for="source in displayed.sources" :key="source.id" class="flex items-start justify-between gap-2 px-3.5 py-2 text-xs">
                    <div class="min-w-0 flex-1 space-y-0.5">
                      <p class="wrap-anywhere text-sm font-medium text-foreground">
                        {{ source.sourceLabel || source.fileName }}
                      </p>
                      <p v-if="source.sourceLabel" class="wrap-anywhere text-muted-foreground">{{ source.fileName }}</p>
                      <p class="text-muted-foreground tabular-nums">
                        实收 {{ source.acquiredOn }} · 已关联 {{ source.linkedRowCount }}/{{ source.rowCount }}
                      </p>
                    </div>
                    <Button v-if="source.fileAvailable" variant="ghost" size="sm" class="h-7 shrink-0 px-2 text-primary" as-child>
                      <a :href="`/api/lead-lists/versions/${displayed.id}/sources/${source.id}/download`" :aria-label="`下载${source.fileName}`" download>
                        <Download class="size-3.5" aria-hidden="true" />下载
                      </a>
                    </Button>
                    <Badge v-else variant="quiet" class="shrink-0">已移出</Badge>
                  </li>
                </ul>
              </PopoverContent>
            </Popover>
            <LeadListExport :key="displayed.id" :version-id="displayed.id" :secondary-download="Boolean(selectedRows.length)" :disabled="!showingActive || Boolean(detail.error.value)" />
            <Button :variant="selectedRows.length || route.query.exportJob ? 'outline' : 'default'" size="sm" :disabled="!canSupplement" @click="appending = true">
              <Plus aria-hidden="true" />追加原件与行
            </Button>
          </div>
        </div>

        <div v-if="displayed && displayed.sourceCount > 1" class="hidden min-w-0 items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex" role="group" aria-label="按原件快速筛选">
          <span class="shrink-0 text-xs text-muted-foreground">按原件（已关联/总行）：</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            class="h-7 shrink-0 rounded-sm px-2.5 text-xs tabular-nums"
            :class="sourceFilter === 'all' ? 'border-primary/40 bg-accent text-primary font-medium' : 'border-transparent bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'"
            :aria-pressed="sourceFilter === 'all'"
            @click="sourceFilter = 'all'"
          >全部 · {{ displayed.linkedRowCount }}/{{ displayed.rowCount }}</Button>
          <Button
            v-for="source in displayed.sources"
            :key="source.id"
            type="button"
            size="sm"
            variant="outline"
            class="h-7 shrink-0 rounded-sm px-2.5 text-xs tabular-nums"
            :class="sourceFilter === String(source.id) ? 'border-primary/40 bg-accent text-primary font-medium' : 'border-transparent bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground'"
            :aria-pressed="sourceFilter === String(source.id)"
            :title="`${source.fileName}（实收 ${source.acquiredOn}）`"
            @click="sourceFilter = String(source.id)"
          >{{ source.sourceLabel || source.fileName }} · {{ source.linkedRowCount }}/{{ source.rowCount }}</Button>
        </div>

        <div v-if="displayed" class="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
          <TableColumnSettings :user="user" :order="settingsOrder" :hidden="settingsHidden" :labels="rowLabels" :required-fields="['name']"
            @configure="configureRows" @reset="resetRowColumns" @select-user="selectUser" />
          <LeadSortSettings v-model="sorts" :fields="rowSortFields" :labels="rowLabels" />
          <template v-if="!selectedRows.length">
            <SingleSelectFilter
              v-if="displayed.sourceCount > 1"
              v-model="sourceFilter"
              :options="sourceSelectOptions"
              :placeholder="`全部原件（${displayed.sourceCount}）`"
              ariaLabel="按原件筛选"
              class="h-8 sm:hidden"
            />
            <SingleSelectFilter v-model="linkedFilter" :options="linkedOptions" placeholder="全部关联状态" ariaLabel="按关联状态筛选" class="h-8" />
            <Button v-if="activeSource && activeSource.fileAvailable" variant="ghost" size="sm" class="h-8 px-2 text-xs text-primary" as-child>
              <a :href="`/api/lead-lists/versions/${displayed.id}/sources/${activeSource.id}/download`" :aria-label="`下载${activeSource.fileName}`" download>
                <Download class="size-3.5" aria-hidden="true" />下载当前原件
              </a>
            </Button>
            <span role="status" class="sr-only">已选 0 行<template v-if="unlinkedCount > batchLimit"> · 每批最多 {{ batchLimit }} 行</template></span>
            <div class="ml-auto flex flex-wrap items-center gap-1.5">
              <Button v-if="unlinkedCount" variant="outline" size="sm" :disabled="!canSupplement" @click="selectVersion">
                {{ unlinkedCount > batchLimit ? `选择前 ${batchLimit} 行` : '全选本版本未关联行' }}
              </Button>
              <Button :variant="route.query.exportJob ? 'outline' : 'default'" size="sm" class="sm:hidden" :disabled="!canSupplement" @click="appending = true">
                <Plus aria-hidden="true" />追加原件与行
              </Button>
            </div>
          </template>
        </div>
        <TableActiveSorts v-if="displayed" v-model="sorts" :labels="rowLabels" />
        <ActiveFilterBar v-if="displayed" compact :items="activeFilters" @remove="key => key === 'source' ? sourceFilter = 'all' : linkedFilter = 'all'" @clear="clearFilters" />

        <div v-if="displayed && selectedRows.length" role="group" aria-label="已选行操作"
          class="flex min-w-0 flex-wrap items-center gap-1.5 rounded-md border border-primary/20 bg-accent/70 px-2 py-1">
          <span role="status" class="text-xs font-medium text-foreground tabular-nums">
            已选 {{ selectedRows.length }} 行<span v-if="unlinkedCount > batchLimit" class="font-normal text-muted-foreground"> · 每批最多 {{ batchLimit }} 行</span>
          </span>
          <Button variant="ghost" size="sm" class="h-7 px-2 text-xs" :disabled="submitting" @click="selection.clear()">清除选择</Button>
          <div class="ml-auto flex flex-wrap items-center gap-2">
            <Button v-if="unlinkedCount > selectedRows.length" variant="outline" size="sm" :disabled="!canSupplement" @click="selectVersion">
              {{ unlinkedCount > batchLimit ? `选择前 ${batchLimit} 行` : '全选本版本未关联行' }}
            </Button>
            <Button size="sm" :disabled="!canSupplement" @click="openSupplement(selectedRows)">
              批量补充到基础库（{{ selectedRows.length }}）
            </Button>
          </div>
        </div>
        <LeadListRegistration v-if="displayed && appending && catalog.data.value" :key="displayed.id" v-model:open="appending"
          :version="displayed" :catalog="catalog.data.value" :identity-counts="identityCounts" @registered="appended" />
      </template>

      <TableFailureState v-if="catalog.error.value" title="名单目录加载失败" compact :pending="catalog.isLoading.value" @retry="catalog.refetch()" />
      <TableFailureState v-if="detail.error.value" :class="{ 'lead-retained-failure': displayed }" title="名单详情加载失败" :compact="Boolean(displayed)" :description="retainedDescription ?? (displayed ? '仍显示上次成功读取的名单。' : undefined)" :pending="detail.isLoading.value" @retry="detail.refetch()" />
      <TableFailureState v-if="identities.error.value" title="重复企业提示加载失败" compact @retry="identities.refetch()" />
      <TableFailureState v-if="selectionError" :title="selectionError" compact @retry="selectVersion" />

      <template v-if="displayed">
        <div v-if="visibleRows.length" ref="lead-rows" class="data-table-scroll" role="region" aria-label="名单企业" tabindex="0">
          <Table class="data-table w-full">
            <TableHeader><TableRow>
              <TableHead scope="col" class="w-9 px-2 text-center sm:w-10 sm:px-3">
                <Checkbox aria-label="全选本页未关联行" :model-value="pageSelection"
                  :disabled="!canSupplement || !unlinkedOnPage.length || (selection.size >= batchLimit && pageSelection === false)"
                  @update:model-value="selectRows(unlinkedOnPage, $event === true)">
                  <Minus v-if="pageSelection === 'indeterminate'" class="size-3.5" />
                  <Check v-else class="size-3.5" />
                </Checkbox>
              </TableHead>
              <TableHead v-for="field in rowColumns" :key="field" scope="col"
                :class="{ 'sticky left-0 z-(--z-sticky-head) border-r border-(--border-secondary) bg-(--surface-sunken)': field === 'name', 'text-right': field === 'rowNumber', 'text-center': field === 'linked' }"
                :aria-sort="displayedSorts[0]?.field === field ? (displayedSorts[0].direction === 'asc' ? 'ascending' : 'descending') : undefined">
                <span v-if="field === 'source'">{{ rowLabels[field] }}</span>
                <TableSortHeading v-else :field="field" :label="rowLabels[field]" :rules="displayedSorts"
                  @sort="sorts = toggleSort(sorts, field)" />
              </TableHead>
              <TableHead scope="col" class="table-sticky-action-head px-2 text-center">操作</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              <TableRow v-for="item in visibleRows" :key="item.id">
                <TableCell class="px-2 text-center sm:px-3">
                  <Checkbox :aria-label="`选择第 ${item.rowNumber} 行：${item.name}`" :model-value="selection.has(item.id)"
                    :disabled="!canSupplement || item.enterpriseId !== null || (selection.size >= batchLimit && !selection.has(item.id))"
                    @update:model-value="selectRows([item], $event === true)" />
                </TableCell>
                <TableCell v-for="field in rowColumns" :key="field"
                  :class="{ 'table-sticky-action-cell left-0 right-auto w-28 max-w-36 whitespace-normal wrap-anywhere shadow-[inset_-1px_0_0_var(--border-secondary)] sm:max-w-64': field === 'name',
                    'text-right tabular-nums': field === 'rowNumber', 'text-center': field === 'linked', 'whitespace-normal wrap-anywhere': field === 'note' }">
                  <div v-if="field === 'name'" class="flex min-w-20 flex-wrap items-center gap-1.5">
                    <span class="font-medium text-foreground">{{ item.name }}</span>
                    <Badge v-if="matchingLeadRows(identityCounts, item) > 1" variant="warning" class="text-foreground" title="该企业在本期多份原件或行中重复出现">本期重复</Badge>
                  </div>
                  <span v-else-if="field === 'source'">{{ sourceNames.get(item.sourceId) }}</span>
                  <span v-else-if="field !== 'linked'" :class="{ 'whitespace-nowrap font-mono text-xs tabular-nums': field === 'uscc' }">{{ item[field] ?? '—' }}</span>
                  <Badge v-else-if="item.enterpriseId" variant="success">已关联</Badge>
                  <span v-else class="text-muted-foreground">未关联</span>
                </TableCell>
                <TableCell class="table-sticky-action-cell w-px px-2 text-center">
                  <span v-if="item.enterpriseId" aria-label="已完成补充" class="text-muted-foreground">—</span>
                  <Button v-else variant="outline" size="xs" class="h-7" :disabled="!canSupplement" :aria-label="`补充企业基础库：${item.name}`" @click="openSupplement([item])">补充入库</Button>
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
        <Empty v-else>
          <EmptyHeader>
            <EmptyMedia variant="icon"><FileText aria-hidden="true" /></EmptyMedia>
            <EmptyTitle>{{ hasActiveFilters ? '没有符合筛选条件的企业行' : '暂无名单企业' }}</EmptyTitle>
            <EmptyDescription v-if="hasActiveFilters">调整原件或关联状态筛选，即可查看本期全部名单。</EmptyDescription>
          </EmptyHeader>
          <EmptyContent v-if="hasActiveFilters">
            <Button variant="outline" size="sm" @click="clearFilters">清除筛选</Button>
          </EmptyContent>
        </Empty>
      </template>

      <template #footer>
        <TablePagination
          v-if="displayed && displayed.total > 0" in-card :page="displayed.page" :page-size="displayed.pageSize" :total="displayed.total"
          :loading="paginationDisabled" unit="行"
          @update:page="page = $event" @update:page-size="pageSize = $event"
        />
      </template>
    </DataTableCard>
    <EnterpriseBatchSupplementDrawer
      v-if="reviewing" :open="true" :rows="reviewing.rows" :submitting="submitting" :submit-error="submitError"
      @update:open="reviewing = null" @submit="supplement"
    />
  </WorkspacePage>
</template>

<style scoped>
@media (width < 40rem) {
  .lead-retained-failure {
    padding: 0.375rem 0.5rem;
  }
  .lead-retained-failure :deep(> div) {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 0.125rem 0.5rem;
  }
  .lead-retained-failure :deep(> div > svg) {
    display: none;
  }
  .lead-retained-failure :deep(> div > div) {
    display: contents;
  }
  .lead-retained-failure :deep(p + p) {
    grid-column: 1 / -1;
    margin: 0;
    line-height: 1rem;
  }
  .lead-retained-failure :deep(button) {
    grid-area: 1 / 2;
  }
}
</style>
