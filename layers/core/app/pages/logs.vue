<script setup lang="ts">
import TableSortHeading from '#core/app/components/TableSortHeading.vue'
import TableActiveSorts from '#core/app/components/TableActiveSorts.vue'
import { primaryAriaSort, toggleTableSort } from '#core/lib/table-sort'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import { describeTableSort, encodeTableSort, readTableSort, type TableSort } from '../../lib/table-sort'
import { logSortLabels } from '../../lib/logging/list-sort'
import TableSortSettings from '../components/TableSortSettings.vue'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { LogFilter, LogSummary } from '#core/lib/logging/contract'
import { logBrowserHeaders, logErrorMessage, useLogRead } from '#core/app/composables/useLogRead'
import { describeLogRow, sourceLabel, outcomeLabel, logModuleLabel } from '#core/app/components/logs/logPresentation'
import LogFilters from '#core/app/components/logs/LogFilters.vue'
import LogDetail from '#core/app/components/logs/LogDetail.vue'
import LogManagement from '#core/app/components/logs/LogManagement.vue'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import DetailDrawer from '#core/app/components/DetailDrawer.vue'
import SectionCard from '#core/app/components/SectionCard.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '#core/app/components/ui/tabs'
import { Button } from '#core/app/components/ui/button'
import { Badge } from '#core/app/components/ui/badge'
import { Skeleton } from '#core/app/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '#core/app/components/ui/table'
import TablePagination from '#core/app/components/TablePagination.vue'
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from '#core/app/components/ui/empty'
useHead({ title: '运行日志' })
const route = useRoute(),
  router = useRouter()
const activeTab = computed({
  get: () => route.query.tab === 'settings' ? 'settings' : 'logs',
  set: (value: string | number) => {
    selected.value = ''
    void router.replace({ path: '/logs', query: { ...route.query, tab: value === 'settings' ? 'settings' : undefined } })
  }
})
const settingsVisited = ref(false)
watch(activeTab, value => { if (value === 'settings') settingsVisited.value = true }, { immediate: true })
const filter = computed<LogFilter>((previous) => {
  const current: LogFilter = Object.fromEntries(
    [
      'from',
      'to',
      'level',
      'source',
      'module',
      'operation',
      'outcome',
      'requestId',
      'traceId',
      'taskId',
      'fileId',
      'batchId',
      'actorId',
      'resourceId'
    ].flatMap((key) =>
      typeof route.query[key] === 'string' && route.query[key] ? [[key, route.query[key]]] : []
    )
  )
  return previous && JSON.stringify(previous) === JSON.stringify(current) ? previous : current
})
const sorts = ref<TableSort[]>([])
const limit = ref(25),
  cursors = ref<(string | undefined)[]>([undefined]),
  page = ref(1),
  selected = ref('')
watch(
  [filter, sorts],
  () => {
    cursors.value = [undefined]
    page.value = 1
    selected.value = ''
  },
  { flush: 'sync' }
)
const key = computed(() =>
  JSON.stringify({
    sort: encodeTableSort(sorts.value),
    filter: filter.value,
    limit: limit.value,
    cursor: cursors.value[page.value - 1],
    page: page.value
  })
)
type ListView = {
  rows: LogSummary[]
  nextCursor: string | null
  // 旧后端没有 writeUnknown；缺失按 0 读，不补造计数。
  status: { dropped: number; unavailable: boolean; since: string; writeUnknown?: number }
}
const { data, sourceKey, loading, error, refresh } = useLogRead(key, (target, signal) => {
  const request = JSON.parse(target)
  return $fetch<ListView>('/api/logs', {
    headers: logBrowserHeaders,
    retry: 0,
    query: { ...request.filter, sort: request.sort, limit: request.limit, cursor: request.cursor },
    signal
  })
})
const source = computed(() =>
  sourceKey.value
    ? (JSON.parse(sourceKey.value) as { filter: LogFilter; sort?: string; page: number; limit: number })
    : null
)
const stale = computed(() => sourceKey.value !== key.value)
const rows = computed(() => data.value?.rows ?? [])
// Only pages with a known cursor boundary can be selected. A changed boundary
// invalidates later page numbers instead of reusing a different result range.
watch([data, sourceKey, loading], () => {
  if (loading.value || error.value || sourceKey.value !== key.value || !data.value) return
  const boundary = data.value.nextCursor
  if (!boundary) cursors.value = cursors.value.slice(0, page.value)
  else if (cursors.value[page.value] !== boundary)
    cursors.value = [...cursors.value.slice(0, page.value), boundary]
}, { flush: 'post' })
const described = computed(() => rows.value.map(row => {
  const view = describeLogRow(row)
  const isHttpRoute = row.source === 'http' && !!row.httpRoute
  return { row, view, isHttpRoute, targetLabel: isHttpRoute ? (row.httpMethod ?? '接口请求') : view.target.text }
}))
/** 首次读取（还没有任何结果）才铺骨架；刷新/换页保留旧结果。 */
const firstLoad = computed(() => loading.value && !data.value && !error.value)

const FILTER_LABELS: Record<string, string> = {
  from: '开始时间',
  to: '结束时间',
  level: '级别',
  source: '来源',
  module: '模块',
  outcome: '结果',
  operation: '操作',
  requestId: '请求标识',
  traceId: '链路标识',
  taskId: '任务标识',
  fileId: '文件编号',
  batchId: '批次标识',
  actorId: '操作人标识',
  resourceId: '资源标识'
}
const localStamp = (iso: string) => {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-')
}
function appliedFilters(value: LogFilter) {
  return Object.entries(FILTER_LABELS).flatMap(([key, label]) => {
    const raw = value[key as keyof LogFilter]
    if (raw === undefined || raw === null || raw === '') return []
    const display = key === 'from' || key === 'to' ? localStamp(String(raw))
      : key === 'source' ? sourceLabel(String(raw))
      : key === 'module' ? logModuleLabel(String(raw))
      : key === 'outcome' ? outcomeLabel(String(raw)) : String(raw)
    return [{ key, value: String(raw), label: `${label} ${display}` }]
  })
}
const chips = computed(() => appliedFilters(filter.value))
function filterSummary(value: LogFilter) {
  return appliedFilters(value).map(item => item.label).join(' · ') || '未设筛选'
}
function removeFilter(key: string) {
  void apply(Object.fromEntries(chips.value.filter(item => item.key !== key).map(item => [item.key, item.value])))
}
/** 旧结果还在时，先说清“看到的是哪一页、哪组条件”。 */
const retainedSummary = computed(() =>
  data.value && source.value
    ? `已保留第 ${source.value.page} 页的 ${rows.value.length} 条旧结果（${filterSummary(source.value.filter)}）`
    : ''
)
const failureDescription = computed(() => {
  const asked = filterSummary(filter.value)
  if (!data.value || !source.value)
    return `筛选已保留（${asked}），可以重新加载。`
  const targetSort = encodeTableSort(sorts.value)
  const order = source.value.sort === targetSort ? '' : `上次排序：${describeTableSort(source.value.sort, logSortLabels)}；请求排序：${describeTableSort(targetSort, logSortLabels)}。`
  return `${retainedSummary.value}；当前筛选（${asked}）未能读取。${order}`
})
const storageWarning = computed(() => {
  const status = data.value?.status
  if (!status) return []
  return [
    status.unavailable ? '日志存储不可用' : '',
    status.dropped > 0 ? `本进程已丢弃 ${status.dropped} 条` : '',
    status.writeUnknown ? `写入结果未知 ${status.writeUnknown} 条` : '',
  ].filter(Boolean)
})
async function apply(value: Record<string, string>) {
  requestReset()
  await router.push({ path: '/logs', query: value })
}
function resize(value: unknown) {
  requestReset(true)
  limit.value = Number(value)
  cursors.value = [undefined]
  page.value = 1
}
function next() {
  if (!loading.value && !error.value && !stale.value && data.value?.nextCursor) {
    cursors.value[page.value] = data.value.nextCursor
    goToPage(page.value + 1)
  }
}
function goToPage(value: number) {
  if (loading.value || !Number.isInteger(value) || value < 1 || value > cursors.value.length) return
  if (value > 1 && !cursors.value[value - 1]) return
  if (value === page.value) {
    if (error.value) { requestReset(true); void refresh() }
    return
  }
  requestReset(true)
  page.value = value
}
function previous() {
  goToPage(page.value - 1)
}
function fresh() {
  requestReset()
  const first = page.value === 1
  cursors.value = [undefined]
  page.value = 1
  if (first) void refresh()
}
/** 人们读的时间；机器值仍留在 `<time :datetime>`。日期用短横线，和任务页同一形状。 */
const dated = (iso: string) =>
  new Date(iso).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-')

// —— 换页/换筛选后回到结果顶部；失败时保持原位置和原结果 ——
const resultsRef = ref<HTMLElement | null>(null)
const tableScrollRef = ref<HTMLElement | null>(null)
const cardListRef = ref<HTMLElement | null>(null)
const pendingReset = ref(false)
const pendingFocus = ref(false)
const tableOverflows = ref(false)
const tableAtBottom = ref(true)
/** 换页要把位置和焦点带回结果顶部；筛选只复位滚动，不把焦点从输入框抢走。 */
function requestReset(focus = false) {
  pendingReset.value = true
  pendingFocus.value = focus
}
function syncTableScroll() {
  const element = tableScrollRef.value
  if (!element) {
    tableOverflows.value = false
    tableAtBottom.value = true
    return
  }
  tableOverflows.value = element.scrollHeight > element.clientHeight + 1
  tableAtBottom.value = element.scrollTop + element.clientHeight >= element.scrollHeight - 2
}
const onTableScroll = () => syncTableScroll()
let tableObserver: ResizeObserver | undefined
watch(tableScrollRef, (element, previousElement) => {
  if (previousElement) tableObserver?.unobserve(previousElement)
  if (element) tableObserver?.observe(element)
  void nextTick(syncTableScroll)
})
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined') {
    tableObserver = new ResizeObserver(() => syncTableScroll())
    if (tableScrollRef.value) tableObserver.observe(tableScrollRef.value)
  }
  void nextTick(syncTableScroll)
})
onBeforeUnmount(() => tableObserver?.disconnect())
watch([rows, loading, error, limit], () => void nextTick(syncTableScroll))
watch([loading, error, data], () => {
  if (!pendingReset.value || loading.value) return
  if (error.value || !data.value) {
    // 失败保留旧结果和原位置；下一次成功的读取才复位。
    if (error.value) pendingReset.value = false
    return
  }
  pendingReset.value = false
  const focusResults = pendingFocus.value
  pendingFocus.value = false
  void nextTick(() => {
    if (tableScrollRef.value) tableScrollRef.value.scrollTop = 0
    if (cardListRef.value) cardListRef.value.scrollTop = 0
    if (focusResults) resultsRef.value?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
  })
})

const anchor = ref('')
function open(id: string) {
  anchor.value = id
  selected.value = id
}
function restoreFocus(event: Event) {
  event.preventDefault()
  const buttons = Array.from(document.querySelectorAll<HTMLElement>('[data-log-detail]'))
  buttons
    .find((b) => b.dataset.logDetail === anchor.value && b.getClientRects().length)
    ?.focus({ preventScroll: true })
}
const columnLabels: Record<string, string> = {
  timestamp: '时间',
  level: '级别',
  source: '来源与模块',
  operation: '操作',
  target: '目标',
  outcome: '结果',
  code: '失败码',
  duration: '耗时',
  http: 'HTTP 状态',
}
const columnWidths: Record<string, string> = {
  timestamp: 'w-[12%]',
  level: 'w-[8%]',
  source: 'w-[12%]',
  operation: 'w-[13%]',
  target: 'w-[15%]',
  outcome: 'w-[9.5%]',
  code: 'w-[11%]',
  duration: 'w-[8%]',
  http: 'w-[6.5%] whitespace-normal leading-4',
}
const displayedSorts = computed(() => readTableSort(source.value?.sort, Object.keys(logSortLabels)))
const fields = Object.keys(columnLabels)
const { visible, user, order, hidden, configure, selectUser, reset } = useTableColumns('logs', fields)
const customColumns = computed(() => visible.value.join() !== fields.join())
</script>
<template>
  <WorkspacePage title="日志" class="gap-2 sm:gap-3">
    <Tabs v-model="activeTab" class="workspace-list-body min-h-0 flex-1 gap-3">
      <TabsList class="shrink-0" aria-label="日志功能">
        <TabsTrigger value="logs" class="min-h-11 sm:min-h-0">运行日志</TabsTrigger>
        <TabsTrigger value="settings" class="min-h-11 sm:min-h-0">日志配置</TabsTrigger>
      </TabsList>
      <TabsContent value="logs" force-mount v-show="activeTab === 'logs'" class="flex min-h-0 flex-col gap-3">
    <section
      ref="resultsRef"
      aria-labelledby="log-list-heading"
      class="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <h2 id="log-list-heading" class="sr-only scroll-mt-16" tabindex="-1">日志列表</h2>
      <DataTableCard
        toolbar-label="日志筛选区"
        filter-scroll
        toolbar-class="gap-3"
      >
        <template #toolbar>
          <LogFilters :filter="filter" @apply="apply">
            <template #sort>
              <TableSortSettings v-model="sorts" :labels="logSortLabels" />
            </template>
            <template #columns>
              <TableColumnSettings :user="user" :order="order" :hidden="hidden" :labels="columnLabels" @configure="configure" @select-user="selectUser" @reset="reset" />
            </template>
            <template #actions>
              <Button v-if="activeTab === 'logs'" type="button" variant="outline" size="sm" :disabled="loading" @click="fresh">刷新最新日志</Button>
            </template>
          </LogFilters>
          <TableActiveSorts v-model="sorts" :labels="logSortLabels" />
          <ActiveFilterBar
            aria-label="已应用筛选"
            :items="chips.map(({ key, label }) => ({ key, label }))"
            :show-clear-min="2"
            @remove="removeFilter"
            @clear="apply({})"
          />
        </template>

        <template #status>
          <TableLoadingStatus :loading="loading" kind="files" label="正在读取运行日志…" />
        </template>

        <p
          v-if="storageWarning.length"
          role="status"
          class="text-muted-foreground shrink-0 border-b px-4 py-2 text-table leading-5"
        >
          <span class="font-medium tabular-nums" :class="{ 'text-destructive': data?.status?.unavailable }">{{ storageWarning.join(' · ') }}</span>
          <span>。日志缺失不代表业务未执行</span>
        </p>
        <TableFailureState
          v-if="error"
          class="shrink-0"
          :title="`第 ${page} 页日志读取失败`"
          :description="`${logErrorMessage(error)} ${failureDescription}`"
          :compact="!!data"
          :pending="loading"
          @retry="refresh"
        />
        <p
          v-else-if="stale && data"
          role="status"
          class="text-muted-foreground shrink-0 border-b px-4 py-2 text-table leading-5 break-all"
        >
          正在读取当前筛选。{{ retainedSummary }}。
        </p>
        <template v-if="!error || data">
          <div class="relative flex min-h-0 flex-1 flex-col">
            <!-- 结果区只有这一层纵向滚动：表头吸顶，分页始终留在卡的底部。
                 行尾留一点渐隐，提示下面还有行，不让裁切读成渲染错误。 -->
            <div
              ref="tableScrollRef"
              data-testid="log-table-scroll"
              class="data-table-scroll min-h-0 flex-1" :class="customColumns ? 'block' : 'hidden sm:block'"
              @scroll.passive="onTableScroll"
            >
              <Table class="data-table w-full table-fixed" :style="{ minWidth: Math.min(940, 100 * visible.length + 72) + 'px' }">
                <TableHeader><TableRow class="hover:bg-transparent">
                  <TableHead v-for="(field, index) in visible" :key="field" :class="index > 0 ? columnWidths[field] : undefined" :aria-sort="primaryAriaSort(displayedSorts, field)">
                    <TableSortHeading v-if="field in logSortLabels" :field="field" :label="columnLabels[field]!" :rules="displayedSorts" @sort="sorts = toggleTableSort(sorts, field)" />
                    <template v-else>{{ columnLabels[field] }}</template>
                  </TableHead>
                  <TableHead class="table-sticky-action-head w-[76px]">详情</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  <TableRow
                    v-for="n in firstLoad ? limit : 0"
                    :key="`skeleton-${n}`"
                    data-testid="log-row-skeleton"
                    aria-hidden="true"
                  >
                    <TableCell v-for="field in visible" :key="field"><Skeleton class="h-4 w-3/4" /></TableCell>
                    <TableCell><Skeleton class="h-8 w-14" /></TableCell>
                  </TableRow>
                  <TableRow v-for="item in described" :key="item.row.id">
                    <template v-for="field in visible" :key="field">
                      <TableCell v-if="field === 'timestamp'" class="overflow-hidden">
                        <time
                          :datetime="item.row.timestamp"
                          :title="item.row.timestamp"
                          class="block text-table tabular-nums whitespace-normal"
                          >{{ dated(item.row.timestamp) }}</time
                        >
                      </TableCell>
                      <TableCell v-else-if="field === 'level'" class="overflow-hidden">
                        <Badge
                          :variant="item.view.levelVariant"
                          class="w-12 shrink-0 justify-center"
                          >{{ item.row.level }}</Badge
                        >
                      </TableCell>
                      <TableCell v-else-if="field === 'source'" class="overflow-hidden">
                        <div class="flex min-w-0 flex-col leading-4">
                          <span class="whitespace-normal wrap-anywhere text-table" :title="item.view.sourceLabel">{{
                            item.view.sourceLabel
                          }}</span>
                          <span data-log-field="module" class="text-muted-foreground text-xs">
                            {{ logModuleLabel(item.row.module) }}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell v-else-if="field === 'operation'" class="overflow-hidden">
                        <div class="flex min-w-0 flex-col leading-4">
                          <span
                            class="truncate text-table"
                            :title="item.view.operationLabel ?? item.view.operationCode"
                            >{{ item.view.operationLabel ?? item.view.operationCode }}</span
                          >
                        </div>
                      </TableCell>
                      <TableCell v-else-if="field === 'target'" class="overflow-hidden">
                        <span
                          class="block min-w-0 truncate text-table"
                          :class="item.view.target.missing ? 'text-muted-foreground' : ''"
                          :title="item.targetLabel"
                          >{{ item.targetLabel }}</span
                        >
                        <span
                          v-if="item.view.target.untrusted"
                          class="text-muted-foreground block truncate text-xs"
                          >UNTRUSTED</span
                        >
                      </TableCell>
                      <TableCell v-else-if="field === 'outcome'" class="overflow-hidden">
                        <Badge
                          :variant="item.view.outcomeVariant"
                          :title="item.view.outcomeCode"
                          >{{ item.view.outcomeLabel }}</Badge
                        >
                      </TableCell>
                      <TableCell v-else-if="field === 'code'" class="overflow-hidden">
                        <span
                          class="block truncate font-mono text-xs"
                          :class="item.view.errorCodePresent ? '' : 'font-sans text-muted-foreground'"
                          :title="item.view.errorCodeText"
                          >{{ item.view.errorCodeText }}</span
                        >
                      </TableCell>
                      <TableCell v-else-if="field === 'duration'" class="overflow-hidden">
                        <span
                          class="block truncate text-table tabular-nums"
                          :class="item.view.durationMissing ? 'text-muted-foreground' : ''"
                          :title="item.view.durationText"
                          >{{ item.view.durationText }}</span
                        >
                      </TableCell>
                      <TableCell v-else-if="field === 'http'" class="overflow-hidden">
                        <span
                          class="block truncate text-table tabular-nums"
                          :class="
                            item.view.statusMissing || !item.view.statusApplicable
                              ? 'text-muted-foreground'
                              : ''
                          "
                          :title="item.view.statusText"
                          >{{ item.view.statusText }}</span
                        >
                      </TableCell>
                    </template>
                    <TableCell class="table-sticky-action-cell overflow-hidden">
                      <Button
                        variant="outline"
                        size="sm"
                        :data-log-detail="item.row.id"
                        :aria-label="`查看日志 ${item.row.operation} ${item.row.id}`"
                        @click="open(item.row.id)"
                        >查看</Button
                      >
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
              <Empty v-if="!rows.length && !loading" class="border-0 py-12"
                ><EmptyHeader
                  ><EmptyTitle>没有符合条件的运行日志</EmptyTitle
                  ><EmptyDescription class="text-balance"
                    >可调整筛选。日志可能已过期或清理，不能据此判断业务是否执行。</EmptyDescription
                  ></EmptyHeader
                ></Empty
              >
            </div>
            <!-- 窄屏用同一份数据的摘要：来源与操作各自带词，不必横向滚动。 -->
            <ul
              v-if="(rows.length || firstLoad) && !customColumns"
              ref="cardListRef"
              data-testid="log-card-list"
              class="data-table-scroll flex min-h-0 min-w-0 flex-1 flex-col divide-y sm:hidden"
              aria-label="运行日志列表"
            >
              <template v-if="firstLoad">
                <li
                  v-for="n in limit"
                  :key="`skeleton-${n}`"
                  data-testid="log-card-skeleton"
                  class="flex min-w-0 flex-col gap-2 p-3"
                  aria-hidden="true"
                >
                  <div class="flex items-start justify-between gap-3">
                    <div class="flex min-w-0 flex-col gap-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <Skeleton class="h-5 w-12" /><Skeleton class="h-5 w-32" />
                      </div>
                      <div class="flex min-w-0 items-baseline gap-1.5">
                        <Skeleton class="h-3 w-8 shrink-0" /><Skeleton class="h-5 w-40" />
                      </div>
                    </div>
                    <Skeleton class="h-11 w-14" />
                  </div>
                  <div class="flex min-w-0 flex-col gap-1">
                    <div
                      v-for="row in 5"
                      :key="row"
                      class="flex min-w-0 items-baseline gap-1.5"
                      data-skeleton-row
                    >
                      <Skeleton class="h-3 w-10 shrink-0" />
                      <Skeleton class="h-5 max-w-full" :class="row === 3 ? 'w-56' : 'w-40'" />
                    </div>
                  </div>
                </li>
              </template>
              <li
                v-for="item in described"
                :key="item.row.id"
                class="flex min-w-0 flex-col gap-2 p-3"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="flex min-w-0 flex-col gap-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <Badge
                        :variant="item.view.levelVariant"
                        class="w-12 justify-center"
                        >{{ item.row.level }}</Badge
                      >
                      <time
                        :datetime="item.row.timestamp"
                        :title="item.row.timestamp"
                        class="text-table tabular-nums"
                        >{{ dated(item.row.timestamp) }}</time
                      >
                    </div>
                    <div class="flex min-w-0 items-baseline gap-1.5">
                      <span class="text-muted-foreground shrink-0 text-xs">操作</span>
                      <span class="min-w-0 wrap-anywhere text-table">{{ item.view.operationLabel ?? item.view.operationCode }}</span>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    class="min-h-11 shrink-0"
                    :data-log-detail="item.row.id"
                    :aria-label="`查看日志 ${item.row.operation} ${item.row.id}`"
                    @click="open(item.row.id)"
                    >查看</Button
                  >
                </div>
                <div class="flex min-w-0 flex-col gap-1 text-table">
                  <div class="flex min-w-0 items-baseline gap-1.5">
                    <span class="text-muted-foreground shrink-0 text-xs">来源</span>
                    <span class="min-w-0 wrap-anywhere">{{ item.view.sourceLabel }}</span>
                  </div>
                  <div class="flex min-w-0 items-baseline gap-1.5">
                    <span class="text-muted-foreground shrink-0 text-xs">模块</span>
                    <span class="min-w-0 break-all">{{ logModuleLabel(item.row.module) }}</span>
                  </div>
                  <div class="flex min-w-0 items-baseline gap-1.5">
                    <span class="text-muted-foreground shrink-0 text-xs">结果</span>
                    <Badge
                      :variant="item.view.outcomeVariant"
                      :title="item.view.outcomeCode"
                      >{{ item.view.outcomeLabel }}</Badge
                    >
                  </div>
                  <div class="flex min-w-0 items-baseline gap-1.5" data-log-field="errorCode">
                    <span class="text-muted-foreground shrink-0 text-xs">失败码</span>
                    <span
                      class="min-w-0 break-all font-mono text-xs"
                      :class="item.view.errorCodePresent ? '' : 'font-sans text-muted-foreground'"
                      >{{ item.view.errorCodeText }}</span
                    >
                  </div>
                  <div v-if="!item.isHttpRoute" class="flex min-w-0 items-baseline gap-1.5">
                    <span class="text-muted-foreground shrink-0 text-xs">目标</span>
                    <span
                      class="min-w-0 break-all"
                      :class="item.view.target.missing ? 'text-muted-foreground' : ''"
                      >{{ item.view.target.text }}<template v-if="item.view.target.untrusted"
                        >&nbsp;· UNTRUSTED</template
                      ></span
                    >
                  </div>
                  <div v-if="item.view.statusApplicable" class="flex min-w-0 items-baseline gap-1.5">
                    <span class="text-muted-foreground shrink-0 text-xs">HTTP 状态</span>
                    <span
                      class="min-w-0 tabular-nums"
                      :class="item.view.statusMissing ? 'text-muted-foreground' : ''"
                      >{{ item.view.statusText }}</span
                    >
                  </div>
                  <div class="flex min-w-0 items-baseline gap-1.5">
                    <span class="text-muted-foreground shrink-0 text-xs">耗时</span>
                    <span
                      class="min-w-0 tabular-nums"
                      :class="item.view.durationMissing ? 'text-muted-foreground' : ''"
                      >{{ item.view.durationText }}</span
                    >
                  </div>
                </div>
              </li>
            </ul>
            <Empty v-if="!rows.length && !loading" class="border-0 sm:hidden"
              ><EmptyHeader
                ><EmptyTitle>没有符合条件的运行日志</EmptyTitle
                ><EmptyDescription class="text-balance"
                  >可调整筛选。日志可能已过期或清理，不能据此判断业务是否执行。</EmptyDescription
                ></EmptyHeader
              ></Empty
            >
            <div
              v-if="tableOverflows && !tableAtBottom"
              class="from-card pointer-events-none absolute inset-x-0 bottom-0 hidden h-8 bg-gradient-to-t to-transparent sm:block"
              aria-hidden="true"
            />
          </div>
        </template>

        <!-- 分页：复用 cursor 表达与它自己的尺寸所有权；接口没有 total，不编造总页数。 -->
        <template #footer>
          <TablePagination
              in-card mode="cursor"
              :page="source?.page ?? page"
              :page-size="limit"
              unit="条"
              :max-page-size="100"
              :loading="loading"
              :has-next="!error && !stale && !!data?.nextCursor"
              :known-page-count="cursors.length"
              @update:page-size="resize"
              @previous="previous"
              @next="next"
              @update:page="goToPage"
              >{{ firstLoad ? '正在读取…' : `本页 ${rows.length} 条 · 第 ${source?.page ?? page} 页` }}</TablePagination
          >
        </template>
      </DataTableCard>
    </section>
      </TabsContent>
      <TabsContent value="settings" force-mount v-show="activeTab === 'settings'" class="min-h-0 overflow-y-auto">
        <!-- 配置四个区域共用这一层卡片表面；标题已经在 tab 上，不再重复“日志配置”。 -->
        <SectionCard data-testid="log-settings-card" class="w-full" body-class="p-4 sm:p-6">
          <LogManagement v-if="settingsVisited" :filter="filter" @changed="fresh" />
        </SectionCard>
      </TabsContent>
    </Tabs>
    <DetailDrawer
      :open="!!selected"
      title="运行日志详情"
      description="按需读取脱敏字段；审计与回执标识仅为引用。"
      floating-size="standard"
      @update:open="value => { if (!value) selected = '' }"
      @close-auto-focus="restoreFocus"
    >
      <LogDetail v-if="selected" :id="selected" />
    </DetailDrawer>
  </WorkspacePage>
</template>
