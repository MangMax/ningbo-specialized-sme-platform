<script setup lang="ts">
import { describeTableSort, encodeTableSort, readTableSort } from '#core/lib/table-sort'
import { useTaskCenterUi } from '#core/app/task-center-ui'
import TaskDetail from '#core/app/components/tasks/TaskDetail.vue'
import LegacyPullSummary from '#core/app/components/tasks/LegacyPullSummary.vue'
import { computed, ref, watch } from 'vue'
import LegacyEnterprisePullButton from '#core/app/components/tasks/LegacyEnterprisePullButton.vue'
import TaskListPanel from '#core/app/components/tasks/TaskListPanel.vue'
import { LEGACY_ENTERPRISE_PULL_KIND } from '#core/lib/legacy-enterprise-pull'
import { TASK_STATES, taskBrowserHeaders, type TaskList } from '#core/lib/task-center'
import { getPullJobs, getTaskGroups, resolveTaskFilters, getTaskTabs } from '#core/lib/task-catalog'
import { JOB_STATES, type JobState } from '#core/lib/job'
import { useTaskSnapshot } from '#core/app/composables/useTaskSnapshot'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import DetailDrawer from '#core/app/components/DetailDrawer.vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import { Button } from '#core/app/components/ui/button'
import { Label } from '#core/app/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '#core/app/components/ui/tabs'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'

useHead({ title: '后台任务' })
const taskTabs = getTaskTabs()
const route = useRoute(), router = useRouter()
const scalar = (raw: unknown) => typeof raw === 'string' ? raw : ''
const filters = computed(() => resolveTaskFilters(route.query.tab, route.query.group))
const tab = computed(() => filters.value.tab.id)
const group = computed(() => filters.value.group?.id)
const pullJobs = computed(() => getPullJobs(tab.value, group.value))
const groups = computed(() => getTaskGroups(tab.value))
const { views, viewFor, nextExpiry } = useTaskCenterUi()
const moduleFilters = [...views].flatMap(([id, ui]) => ui.filter ? [{ ...ui.filter, module: id }] : [])
const resetModuleFilters = Object.fromEntries(moduleFilters.map(({ key }) => [key, undefined]))
const visibleFilters = computed(() => moduleFilters.filter(filter =>
  tab.value === 'all' || tab.value === filter.module && (!group.value || group.value === filter.group)))
const moduleLink = computed(() => {
  const link = views.get(tab.value)?.link
  return !group.value || group.value === link?.group ? link : undefined
})
const state = computed(() => JOB_STATES.includes(scalar(route.query.state) as JobState) ? scalar(route.query.state) : 'all')
const positive = (raw: unknown, fallback: number, max: number) => /^\d+$/.test(scalar(raw)) && Number(raw) > 0 ? Math.min(Number(raw), max) : fallback
const page = computed(() => positive(route.query.page, 1, 1000000)), pageSize = computed(() => positive(route.query.pageSize, 25, 200))
const sortLabels = { kind: '任务类型', id: '任务编号', state: '状态', createdAt: '创建时间' }
const sorts = computed(() => readTableSort(route.query.sort, Object.keys(sortLabels)))
const job = computed(() => scalar(route.query.job))
const moduleQuery = computed(() => Object.fromEntries(moduleFilters.map(filter => [
  filter.key, visibleFilters.value.includes(filter) ? filter.options.find(option => option.value === route.query[filter.key])?.value : undefined,
])))
const selectedState = computed(() => state.value === 'all' ? undefined : TASK_STATES[state.value as JobState])

/** 已生效条件（键：值），交给共享 ActiveFilterBar 摊开与撤销。 */
const activeFilters = computed(() => [
  ...(filters.value.group ? [{ key: 'group', label: `分组：${filters.value.group.label}` }] : []),
  ...(selectedState.value ? [{ key: 'state', label: `状态：${selectedState.value}` }] : []),
  ...visibleFilters.value.flatMap(filter => {
    const selected = filter.options.find(option => option.value === moduleQuery.value[filter.key])
    return selected ? [{ key: filter.key, label: `${filter.label}：${selected.label}` }] : []
  }),
])
function removeFilter(key: string) {
  navigate({ ...(key === 'group' ? resetModuleFilters : {}), [key]: undefined, page: 1, job: undefined })
}
function clearFilters() {
  navigate({ group: undefined, state: undefined, ...resetModuleFilters, page: 1, job: undefined })
}

const params = computed(() => ({
  sort: encodeTableSort(sorts.value), tab: tab.value, group: group.value,
  state: state.value === 'all' ? undefined : state.value, ...moduleQuery.value,
  page: page.value, pageSize: pageSize.value,
}))
const key = computed(() => JSON.stringify([params.value]))
const { data, sourceKey, loading, failed, error, retryIn, refresh } = useTaskSnapshot<TaskList>(
  key,
  signal => $fetch<TaskList>('/api/task-center', { query: params.value, headers: taskBrowserHeaders, signal }),
  list => Array.isArray(list.rows) ? Math.min(...list.rows.map(nextExpiry)) : Infinity,
)
// Only a list payload renders rows; anything partial shows as empty instead of
// throwing mid-render.
const rows = computed(() => Array.isArray(data.value?.rows) ? data.value.rows : [])
const displayedSorts = computed(() => readTableSort(sourceKey.value && JSON.parse(sourceKey.value)[0]?.sort, Object.keys(sortLabels)))
const stale = computed(() => sourceKey.value !== key.value)
// The template handler starts a read; it does not wait for it.
function reload() { void refresh() }
const readOnlyReason = computed(() => {
  if (stale.value) return '正在读取当前筛选，读完即可操作。'
  if (!data.value) return '正在读取任务列表。'
  return ''
})
const failureDescription = computed(() => {
  if (!data.value || !sourceKey.value) return '筛选已保留，将自动退避重试，也可立即重新加载。'
  const [source] = JSON.parse(sourceKey.value) as [{ sort?: string; tab: string; group?: string; state?: JobState } & Record<string, unknown>]
  const sourceState = source.state ? TASK_STATES[source.state] : '全部状态'
  const targetState = state.value === 'all' ? '全部状态' : TASK_STATES[state.value as JobState]
  const scopeLabels = (query: Record<string, unknown>) => moduleFilters.map(filter =>
    filter.options.find(option => option.value === query[filter.key])?.label ?? `全部${filter.label}`)
  const filterLabel = ({ tab, group }: ReturnType<typeof resolveTaskFilters>) => group ? `${tab.label} / ${group.label}` : tab.label
  const targetSort = encodeTableSort(sorts.value)
  const order = source.sort === targetSort ? '' : `上次排序：${describeTableSort(source.sort, sortLabels)}；请求排序：${describeTableSort(targetSort, sortLabels)}。`
  const sourceScope = `${[filterLabel(resolveTaskFilters(source.tab, source.group)), sourceState, ...scopeLabels(source)].join(' / ')}，第 ${data.value.page} 页`
  const targetScope = `${[filterLabel(filters.value), targetState, ...scopeLabels(moduleQuery.value)].join(' / ')}，第 ${page.value} 页`
  const targetClause = targetScope === sourceScope ? '' : `；请求目标为${targetScope}`
  return `保留上次结果（${sourceScope}）${targetClause}。${order}将在 ${retryIn.value / 1000} 秒后重试。`
})
function handleLegacyPullAccepted(id: string, label: string) {
  announce(`已受理「${label}」，请在任务详情中查看进度。`, id)
  accepted({ job: id })
}
function navigate(patch: Record<string, string | number | undefined>) { return router.push({ path: '/tasks', query: { ...route.query, ...patch } }) }
function setTab(value: string | number) {
  if (taskTabs.some(tab => tab.id === value)) void navigate({ tab: String(value), group: undefined, ...resetModuleFilters, page: 1, job: undefined })
}

type TaskNotice = { text: string; tone: 'status' | 'alert'; jobId: string }
const taskNotice = ref<TaskNotice | null>(null)
function announce(text: string, jobId = '', tone: TaskNotice['tone'] = 'status') {
  taskNotice.value = text ? { text, tone, jobId } : null
}
function accepted(query: Record<string, string | number | undefined>) {
  void navigate(query)
  reload()
}
/** Dates for people; the machine value stays on `<time :datetime>`. */
const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' })
const dated = (iso: string | null | undefined) => iso && !Number.isNaN(Date.parse(iso)) ? dateFormat.format(new Date(iso)).replace(/\//g, '-') : (iso ?? '')

// Closing a detail returns to the row that opened it, with focus there again;
// `block: 'nearest'` leaves the list alone when that row is already visible.
const lastOpenedRow = ref('')
function openDetail(id: string) { lastOpenedRow.value = id; void navigate({ job: id }) }
/** Connected *and* rendered: the desktop `<tr>` and the narrow-screen `<li>` carry
 *  the same `data-task-row`, but one of them is `display:none` at any width and a
 *  hidden button cannot take focus. */
const isShown = (element: Element | null | undefined): element is Element => !!element && element.isConnected && element.getClientRects().length > 0
const firstShown = <T extends Element>(selector: string) => Array.from(document.querySelectorAll<T>(selector)).find(isShown)
const closingRow = ref('')
async function closeDetail() {
  closingRow.value = lastOpenedRow.value || job.value
  await navigate({ job: undefined })
}
function restoreListFocus(event: Event) {
  event.preventDefault()
  const id = closingRow.value || lastOpenedRow.value
  const rows = Array.from(document.querySelectorAll<HTMLElement>(`[data-task-row="${id}"]`)).filter(isShown)
  if (rows.length) {
    rows[0]!.scrollIntoView({ block: 'nearest' })
    const target = rows.map(row => row.querySelector<HTMLElement>('[data-row-action]')).find(isShown)
    if (target) { target.focus({ preventScroll: true }); return }
  }
  // The row may not be on this page at all: a task opened from the standing bar
  // or a deep link can belong to another filter. Land on the current view's own
  // anchor instead of dropping the caret on <body>.
  firstShown<HTMLElement>('[data-slot="tabs-trigger"][data-state="active"]')?.focus({ preventScroll: true })
}
// A notice about one task must not follow the reader to the next one.
watch(job, (next, previous) => { if (previous && !next) closingRow.value = previous; if (taskNotice.value && taskNotice.value.jobId && taskNotice.value.jobId !== next) taskNotice.value = null })
</script>
<template>
  <WorkspacePage title="后台任务">
    <!-- 任务列表：分类、筛选、列表与分页同属一个 h2 区块 -->
    <section aria-labelledby="task-list-heading" class="workspace-list-body flex min-w-0 flex-col gap-4">
      <h2 id="task-list-heading" class="sr-only">任务列表</h2>
      <template v-for="[id, view] in views" :key="id">
        <component :is="view.header" v-if="view.header" @open="navigate({ job: $event })" />
      </template>
      <p v-if="taskNotice && !job" :role="taskNotice.tone" :aria-live="taskNotice.tone === 'status' ? 'polite' : 'assertive'" data-testid="task-request-notice" class="text-sm break-words" :class="taskNotice.tone === 'alert' && 'text-destructive'">{{ taskNotice.text }}</p>

      <TaskListPanel
        :sorts="sorts" :sort-labels="sortLabels" :displayed-sorts="displayedSorts" @sort="navigate({ sort: encodeTableSort($event), page: 1 })"
        :rows="rows" :data="data" :page="page" :page-size="pageSize"
        :loading="loading" :failed="failed" :error="error" :stale="stale" :failure-description="failureDescription" :dated="dated"
        @reload="reload" @open-detail="openDetail" @page="navigate({ page: $event })" @page-size="navigate({ pageSize: $event, page: 1 })"
      >
        <template #toolbar>
          <Tabs :model-value="tab" @update:model-value="setTab">
            <TabsList aria-label="任务模块" class="h-auto w-full flex-wrap justify-start">
              <TabsTrigger v-for="entry in taskTabs" :key="entry.id" :value="entry.id" :data-task-tab="entry.id" class="h-auto min-h-11 sm:min-h-8">{{ entry.label }}<span v-if="data && !stale" class="ml-1 tabular-nums">{{ data.counts[entry.id] }}</span></TabsTrigger>
            </TabsList>
          </Tabs>
        </template>
        <template #filters>
            <div v-if="groups.length" class="flex items-center gap-2">
              <Label for="task-group" class="sr-only">分组</Label>
              <Select :model-value="group ?? 'all'" @update:model-value="navigate({ group: $event === 'all' ? undefined : String($event), ...resetModuleFilters, page: 1, job: undefined })">
                <SelectTrigger id="task-group" size="sm" class="bg-card w-36 shadow-none" aria-label="任务分组"><SelectValue /></SelectTrigger>
                <SelectContent class="shadow-none">
                  <SelectItem value="all">全部分组</SelectItem>
                  <SelectItem v-for="entry in groups" :key="entry.id" :value="entry.id">{{ entry.label }}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="flex items-center gap-2">
              <Label for="task-state" class="sr-only">状态</Label>
              <Select :model-value="state" @update:model-value="navigate({ state: String($event), page: 1, job: undefined })">
                <SelectTrigger id="task-state" size="sm" class="bg-card data-[active=true]:border-primary/45 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground w-32 shadow-none active:scale-[0.98] transition-transform duration-150 ease-snap motion-reduce:transition-none motion-reduce:active:scale-100" :data-active="state !== 'all'" aria-label="任务状态"><SelectValue /></SelectTrigger>
                <SelectContent class="shadow-none"><SelectGroup><SelectItem value="all">全部状态</SelectItem><SelectItem v-for="s in JOB_STATES" :key="s" :value="s">{{ TASK_STATES[s] }}</SelectItem></SelectGroup></SelectContent>
              </Select>
            </div>
            <div v-for="filter in visibleFilters" :key="filter.key" class="flex min-w-0 items-center gap-2">
              <Label :for="filter.id" class="sr-only">{{ filter.ariaLabel }}</Label>
              <Select :model-value="moduleQuery[filter.key] ?? 'all'" @update:model-value="navigate({ [filter.key]: $event === 'all' ? undefined : String($event), page: 1, job: undefined })">
                <SelectTrigger :id="filter.id" size="sm" class="bg-card data-[active=true]:border-primary/45 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground w-48 shadow-none active:scale-[0.98] transition-transform duration-150 ease-snap motion-reduce:transition-none motion-reduce:active:scale-100" :data-active="!!moduleQuery[filter.key]" :aria-label="filter.ariaLabel"><SelectValue /></SelectTrigger>
                <SelectContent class="shadow-none"><SelectGroup><SelectItem value="all">全部{{ filter.label }}</SelectItem><SelectItem v-for="entry in filter.options" :key="entry.value" :value="entry.value">{{ entry.label }}</SelectItem></SelectGroup></SelectContent>
              </Select>
            </div>
        </template>
        <template #actions>
            <LegacyEnterprisePullButton
              v-if="data?.authorized && pullJobs.length"
              :jobs="pullJobs"
              :disabled="stale"
              @accepted="handleLegacyPullAccepted"
            />
            <Button v-if="tab === 'core'" as-child variant="outline" size="sm" class="bg-card shadow-none"><NuxtLink to="/ocr">识别校对入口</NuxtLink></Button>
            <Button v-if="moduleLink" as-child variant="outline" size="sm" class="bg-card shadow-none"><NuxtLink :to="moduleLink.to">{{ moduleLink.label }}</NuxtLink></Button>
            <Button size="sm" variant="outline" :disabled="loading" @click="reload">刷新列表</Button>
        </template>
        <template #conditions>
          <ActiveFilterBar :items="activeFilters" @remove="removeFilter" @clear="clearFilters" />
        </template>
        <template #status="{ row }">
          <span v-if="row.legacyEnterprisePull" class="text-muted-foreground flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs tabular-nums">
            <span v-if="row.state === 'failed' || row.state === 'cancelled'" class="text-warning font-medium">部分已提交</span>
            <span v-if="row.state === 'failed' || row.state === 'cancelled'" aria-hidden="true">·</span>
            <span>{{ row.state === 'done' && row.legacyEnterprisePull.updated === 0 ? '无企业变更' : row.legacyPull?.reopened ? `累计更新 ${row.legacyEnterprisePull.updated} 次` : `更新 ${row.legacyEnterprisePull.updated} 家` }}</span>
            <template v-if="row.legacyEnterprisePull.pending > 0 || row.state === 'done'">
              <span aria-hidden="true">·</span>
              <span>身份待核 {{ row.legacyEnterprisePull.pending }} 条</span>
            </template>
            <template v-if="row.legacyEnterprisePull.fieldIssues > 0">
              <span aria-hidden="true">·</span>
              <span class="text-warning font-medium">资料异常 {{ row.legacyEnterprisePull.fieldIssues }} 家</span>
            </template>
          </span>
          <span v-else-if="row.kind === LEGACY_ENTERPRISE_PULL_KIND && (row.state === 'failed' || row.state === 'cancelled')" class="text-muted-foreground text-xs">
            未写入基础库
          </span>
          <span v-if="viewFor(row)?.status?.(row)" class="text-muted-foreground text-xs">{{ viewFor(row)?.status?.(row) }}</span>
        </template>
      </TaskListPanel>
    </section>

    <DetailDrawer
      :open="!!job"
      title="任务详情"
      description="查看任务状态和执行结果。"
      hide-description
      floating-size="standard"
      @update:open="value => { if (!value) void closeDetail() }"
      @close-auto-focus="restoreListFocus"
    >
      <div data-testid="task-detail-scroll">
        <p v-if="taskNotice" :role="taskNotice.tone" :aria-live="taskNotice.tone === 'status' ? 'polite' : 'assertive'" data-testid="task-request-notice" class="mb-4 text-sm break-words" :class="taskNotice.tone === 'alert' && 'text-destructive'">{{ taskNotice.text }}</p>
        <TaskDetail v-if="job" :id="job" :dated="dated" @close="closeDetail" @changed="reload">
          <template #summary="{ task }">
            <LegacyPullSummary v-if="task.legacyPull" :task="task" :dated="dated" />
          </template>
          <template #actions="{ task, current, refresh: refreshDetail, actions }">
            <component
              :is="actions" v-if="actions"
              :task="task" :current="current" :read-only-reason="readOnlyReason" :dated="dated"
              @notice="announce" @accepted="accepted" @refresh="refreshDetail(); reload()"
            />
            <LegacyEnterprisePullButton
              v-else-if="task.kind === LEGACY_ENTERPRISE_PULL_KIND && data?.authorized && task.state === 'done'"
              :jobs="getPullJobs('core', 'enterprise')"
              label="发起新拉取"
              variant="outline"
              size="default"
              :disabled="stale || !current"
              @accepted="handleLegacyPullAccepted"
            />
          </template>
        </TaskDetail>
      </div>
    </DetailDrawer>

  </WorkspacePage>
</template>
