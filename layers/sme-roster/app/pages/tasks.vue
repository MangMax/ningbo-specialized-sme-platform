<script setup lang="ts">
import { describeTableSort, encodeTableSort, readTableSort } from '#core/lib/table-sort'
import { clientRequestReference } from '#core/lib/client-logging/request-reference'
import { computed, ref, watch } from 'vue'
import LegacyEnterprisePullButton from '#core/app/components/tasks/LegacyEnterprisePullButton.vue'
import TaskListPanel from '#core/app/components/tasks/TaskListPanel.vue'
import { TASK_EXPORTS, taskArtifactExpiry, type TaskExportTitle } from '../../lib/sme-roster/task-exports'
import { LEGACY_ENTERPRISE_PULL_KIND } from '#core/lib/legacy-enterprise-pull'
import { TASK_STATES } from '#core/lib/task-center'
import type { TaskList, TaskSummary } from '../../lib/sme-roster/task-summary'
import { getPullJobs, getTaskGroups, resolveTaskFilters, getTaskTabs } from '#core/lib/task-catalog'
import { JOB_STATES, type JobState } from '#core/lib/job'
import { useTaskSnapshot } from '#core/app/composables/useTaskSnapshot'
import { useRosterCurrentExport, rosterTaskBrowserHeaders } from '#sme-roster/app/composables/useRosterCurrentExport'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import DetailDrawer from '#core/app/components/DetailDrawer.vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import { Button } from '#core/app/components/ui/button'
import { ENTERPRISE_LIST_TITLE } from '#sme-roster/lib/labels'
import { ROSTER_LEDGER_PATH } from '#sme-roster/lib/sme-roster/routes'
import { Label } from '#core/app/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '#core/app/components/ui/tabs'
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { Badge } from '#core/app/components/ui/badge'
import { Alert } from '#core/app/components/ui/alert'
import { fetchProtectedAppResource } from '#core/lib/admin-auth-client'
useHead({ title: '后台任务' })
const taskTabs = getTaskTabs()
const route = useRoute(), router = useRouter()
const scalar = (raw: unknown) => typeof raw === 'string' ? raw : ''
const filters = computed(() => resolveTaskFilters(route.query.tab, route.query.group))
const tab = computed(() => filters.value.tab.id)
const group = computed(() => filters.value.group?.id)
const pullJobs = computed(() => getPullJobs(tab.value, group.value))
const groups = computed(() => getTaskGroups(tab.value))
const showsRosterTools = computed(() => tab.value === 'sme-roster' && (!group.value || group.value === 'platform'))
const showsExportFilter = computed(() => tab.value === 'all' || tab.value === 'sme-roster' && (!group.value || group.value === 'export'))
const state = computed(() => JOB_STATES.includes(scalar(route.query.state) as JobState) ? scalar(route.query.state) : 'all')
const positive = (raw: unknown, fallback: number, max: number) => /^\d+$/.test(scalar(raw)) && Number(raw) > 0 ? Math.min(Number(raw), max) : fallback
const page = computed(() => positive(route.query.page, 1, 1000000)), pageSize = computed(() => positive(route.query.pageSize, 25, 200))
const sortLabels = { kind: '任务类型', id: '任务编号', state: '状态', createdAt: '创建时间' }
const sorts = computed(() => readTableSort(route.query.sort, Object.keys(sortLabels)))
const job = computed(() => scalar(route.query.job))
const titleCode = computed(() => showsExportFilter.value && TASK_EXPORTS.some(t => t.titleCode === route.query.titleCode) ? scalar(route.query.titleCode) : 'all')
const selectedExportTitle = computed(() => TASK_EXPORTS.find(entry => entry.titleCode === titleCode.value)?.label)
const selectedState = computed(() => state.value === 'all' ? undefined : TASK_STATES[state.value as JobState])

/** 已生效条件（键：值），交给共享 ActiveFilterBar 摊开与撤销。 */
const activeFilters = computed(() => [
  ...(filters.value.group ? [{ key: 'group', label: `分组：${filters.value.group.label}` }] : []),
  ...(selectedState.value ? [{ key: 'state', label: `状态：${selectedState.value}` }] : []),
  ...(selectedExportTitle.value ? [{ key: 'titleCode', label: `称号：${selectedExportTitle.value}` }] : []),
])
function removeFilter(key: string) {
  if (key === 'group') navigate({ group: undefined, titleCode: undefined, page: 1, job: undefined })
  else if (key === 'state') navigate({ state: undefined, page: 1, job: undefined })
  else if (key === 'titleCode') navigate({ titleCode: undefined, page: 1, job: undefined })
}
function clearFilters() {
  navigate({ group: undefined, state: undefined, titleCode: undefined, page: 1, job: undefined })
}

const browserHeaders = rosterTaskBrowserHeaders
const params = computed(() => ({ sort: encodeTableSort(sorts.value), tab: tab.value, group: group.value, state: state.value === 'all' ? undefined : state.value, titleCode: titleCode.value === 'all' ? undefined : titleCode.value, page: page.value, pageSize: pageSize.value }))
const key = computed(() => JSON.stringify([params.value]))
const { data, sourceKey, loading, failed, error, retryIn, refresh } = useTaskSnapshot<TaskList>(
  key,
  signal => $fetch<TaskList>('/api/task-center', { query: params.value, headers: browserHeaders, signal }),
  list => Array.isArray(list.rows) ? Math.min(...list.rows.map(taskArtifactExpiry)) : Infinity,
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
  const [source] = JSON.parse(sourceKey.value) as [{ sort?: string; tab: string; group?: string; state?: JobState; titleCode?: string }]
  const sourceState = source.state ? TASK_STATES[source.state] : '全部状态'
  const targetState = state.value === 'all' ? '全部状态' : TASK_STATES[state.value as JobState]
  const titleLabel = (code?: string) => TASK_EXPORTS.find(t => t.titleCode === code)?.label ?? '全部称号'
  const filterLabel = ({ tab, group }: ReturnType<typeof resolveTaskFilters>) => group ? `${tab.label} / ${group.label}` : tab.label
  const targetSort = encodeTableSort(sorts.value)
  const order = source.sort === targetSort ? '' : `上次排序：${describeTableSort(source.sort, sortLabels)}；请求排序：${describeTableSort(targetSort, sortLabels)}。`
  const sourceScope = `${filterLabel(resolveTaskFilters(source.tab, source.group))} / ${sourceState} / ${titleLabel(source.titleCode)}，第 ${data.value.page} 页`
  const targetScope = `${filterLabel(filters.value)} / ${targetState} / ${titleLabel(titleCode.value)}，第 ${page.value} 页`
  const targetClause = targetScope === sourceScope ? '' : `；请求目标为${targetScope}`
  return `保留上次结果（${sourceScope}）${targetClause}。${order}将在 ${retryIn.value / 1000} 秒后重试。`
})
function handleLegacyPullAccepted(id: string, label: string) {
  announce(`已受理「${label}」，请在任务详情中查看进度。`, id)
  void navigate({ job: id })
  reload()
}
function navigate(patch: Record<string, string | number | undefined>) { return router.push({ path: '/tasks', query: { ...route.query, ...patch } }) }
function setTab(value: string | number) {
  if (taskTabs.some(tab => tab.id === value)) void navigate({ tab: String(value), group: undefined, titleCode: undefined, page: 1, job: undefined })
}

function regenerate(task: TaskSummary) {
  const code = task.export?.titleCode as TaskExportTitle | null | undefined
  if (code) void submitExport(code, task.id)
}
const { exportRequests, submitting, disabledReason: exportDisabledReason, submitExport: requestExport, discovering, discoveryFailed, discoverExports } = useRosterCurrentExport(readOnlyReason)
const { $clientErrors } = useNuxtApp()
const downloading = ref(false)
// `exportNotice` is the page's **only** live region: whether an export request
// was accepted, and the outcome of a download. The detail card never repeats it,
// so a 202 is announced once. A notice belongs to one task; switching tasks drops it.
type ExportNotice = { text: string, tone: 'status' | 'alert', jobId: string }
const exportNotice = ref<ExportNotice | null>(null)
const announce = (text: string, jobId = '', tone: ExportNotice['tone'] = 'status') => { exportNotice.value = { text, tone, jobId } }
// The export bar states the *request* (accepted / unconfirmed), never the task:
// task state lives on the server and is shown per row and in the detail.
const acceptedExports = computed(() => TASK_EXPORTS
  .map(entry => ({ entry, request: exportRequests.value[`${entry.titleCode}:initial`] }))
  .filter((item): item is { entry: typeof item.entry, request: { clientRequestId: string, jobId: string } } => !!item.request?.jobId)
  .map(item => ({ entry: item.entry, jobId: item.request.jobId })))
async function submitExport(code: TaskExportTitle, regenerateOf: string) {
  exportNotice.value = null
  const result = await requestExport(code, regenerateOf)
  if (!result) return
  if ('error' in result) { announce(result.error, '', 'alert'); return }
  announce('导出已受理；可以离开，稍后从后台任务取回。', result.jobId)
  void navigate({ tab: 'sme-roster', group: 'export', state: undefined, titleCode: code, page: 1, job: result.jobId })
  void refresh()
}
const availabilityLabels = { available: '可下载', expired: '已过期，请重新生成', missing: '文件缺失，请重新生成' }
async function downloadExport(task: TaskSummary, refreshDetail: () => void) {
  const artifact = task.export?.artifact
  if (downloading.value || !task.export?.canDownload || !artifact || artifact.availability !== 'available' || artifact.id !== task.id || artifact.downloadUrl !== `/api/job-artifacts/${task.id}`) return
  let relatedRequestId: string | undefined
  downloading.value = true; exportNotice.value = null
  try {
    const response = await fetchProtectedAppResource(artifact.downloadUrl, { headers: browserHeaders, cache: 'no-store' })
    relatedRequestId = clientRequestReference(response.headers.get('x-request-id'))
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || !response.headers.get('content-disposition')?.includes(`filename="${artifact.filename}"`)) throw new Error('Invalid artifact response')
    const bytes = await response.arrayBuffer()
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
    if (bytes.byteLength !== artifact.size || sha256 !== artifact.sha256) throw new Error('Artifact integrity mismatch')
    const url = URL.createObjectURL(new Blob([bytes], { type: response.headers.get('content-type')! }))
    const link = document.createElement('a'); link.href = url; link.download = artifact.filename; document.body.append(link); link.click(); link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    announce('Excel 已校验并下载；有效期内可重复下载。', task.id)
  } catch {
    $clientErrors?.reportInteractionFailure('task_artifact_download', relatedRequestId)
    announce('下载未完成或文件校验失败。请刷新任务并核对产物可用性；过期或缺失时请重新生成。', task.id, 'alert')
    refreshDetail(); void refresh()
  } finally { downloading.value = false }
}
// Every disabled action names its reason beside itself; disabled buttons receive
// neither pointer nor focus events, so a tooltip could never explain them.
const downloadReason = (task: TaskSummary) => {
  const artifact = task.export?.artifact
  if (!artifact) return '尚无完整产物；失败或取消不会发布文件，可重新生成新的导出。'
  if (artifact.availability !== 'available') return availabilityLabels[artifact.availability]
  if (readOnlyReason.value) return readOnlyReason.value
  if (!task.export?.canDownload) return '服务端当前未开放该产物的下载。'
  return ''
}
const regenerateReason = (task: TaskSummary) => {
  if (task.export?.titleCode && exportDisabledReason(task.export.titleCode as TaskExportTitle)) return exportDisabledReason(task.export.titleCode as TaskExportTitle)
  if (readOnlyReason.value) return readOnlyReason.value
  if (!task.export?.canRegenerate) return task.state === 'queued' || task.state === 'running' ? '任务仍在执行，结束后才能重新生成。' : '当前状态不支持重新生成。'
  return ''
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
watch(job, (next, previous) => { if (previous && !next) closingRow.value = previous; if (exportNotice.value && exportNotice.value.jobId && exportNotice.value.jobId !== next) exportNotice.value = null })
</script>
<template>
  <WorkspacePage title="后台任务">
    <!-- 任务列表：分类、筛选、列表与分页同属一个 h2 区块 -->
    <section aria-labelledby="task-list-heading" class="workspace-list-body flex min-w-0 flex-col gap-4">
      <h2 id="task-list-heading" class="sr-only">任务列表</h2>
      <!-- 本次导出：跨分类常驻，只说“请求”状态，与服务端任务状态分开。
           这是一条常驻状态，不是错误：它用 role=region（不是 Alert 默认的
           role=alert），受理结果只由下面的 export-notice 播报一次。 -->
      <Alert v-if="acceptedExports.length" role="region" data-testid="export-request-bar" aria-label="本次导出" class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <Badge variant="solid">已受理</Badge>
          <span class="text-sm">已受理的导出请求 · {{ acceptedExports.map(item => item.entry.label).join(' / ') }}</span>
        </div>
        <div class="flex flex-wrap gap-2">
          <Button v-for="item in acceptedExports" :key="item.jobId" size="sm" variant="outline" class="min-h-11 sm:min-h-0" @click="navigate({ job: item.jobId })">查看 · {{ item.entry.label }}</Button>
        </div>
      </Alert>
      <!-- 全页唯一的 live region：受理/下载结果只在这里说一次 -->
      <p v-if="exportNotice && !job" :role="exportNotice.tone" :aria-live="exportNotice.tone === 'status' ? 'polite' : 'assertive'" data-testid="export-notice" class="text-sm break-words" :class="exportNotice.tone === 'alert' && 'text-destructive'">{{ exportNotice.text }}</p>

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
          <!-- 每个 Label+Select 自成一组：窄屏折行时标签不会留在上一行、控件掉到下一行 -->
        </template>
        <template #filters>
            <div v-if="groups.length" class="flex items-center gap-2">
              <Label for="task-group" class="sr-only">分组</Label>
              <Select :model-value="group ?? 'all'" @update:model-value="navigate({ group: $event === 'all' ? undefined : String($event), titleCode: undefined, page: 1, job: undefined })">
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
            <div v-if="showsExportFilter" class="flex min-w-0 items-center gap-2">
              <Label for="export-title-filter" class="sr-only">导出称号</Label>
              <Select :model-value="titleCode" @update:model-value="navigate({ titleCode: $event === 'all' ? undefined : String($event), page: 1, job: undefined })">
                <SelectTrigger id="export-title-filter" size="sm" class="bg-card data-[active=true]:border-primary/45 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground w-48 shadow-none active:scale-[0.98] transition-transform duration-150 ease-snap motion-reduce:transition-none motion-reduce:active:scale-100" :data-active="titleCode !== 'all'" aria-label="导出称号"><SelectValue /></SelectTrigger>
                <SelectContent class="shadow-none"><SelectGroup><SelectItem value="all">全部称号</SelectItem><SelectItem v-for="entry in TASK_EXPORTS" :key="entry.titleCode" :value="entry.titleCode">{{ entry.label }}</SelectItem></SelectGroup></SelectContent>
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
            <Button v-if="showsRosterTools" as-child variant="outline" size="sm" class="bg-card shadow-none"><NuxtLink :to="ROSTER_LEDGER_PATH">{{ ENTERPRISE_LIST_TITLE }}</NuxtLink></Button>
            <Button size="sm" variant="outline" :disabled="loading" @click="reload">刷新列表</Button></template>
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
          <span v-if="row.export?.artifact" class="text-muted-foreground text-xs">{{ availabilityLabels[row.export.artifact.availability] }}</span>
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
        <p v-if="exportNotice" :role="exportNotice.tone" :aria-live="exportNotice.tone === 'status' ? 'polite' : 'assertive'" data-testid="export-notice" class="mb-4 text-sm break-words" :class="exportNotice.tone === 'alert' && 'text-destructive'">{{ exportNotice.text }}</p>
        <RosterTaskDetail v-if="job" :id="job" :dated="dated" @close="closeDetail" @changed="refresh">
        <template #summary="{ task }">
          <section
            v-if="task.legacyPull"
            aria-label="旧源同步结果"
            data-testid="legacy-pull-summary"
            class="border-border bg-surface-sunken/50 flex min-w-0 flex-col gap-3 rounded-lg border p-3.5 text-sm"
          >
            <p class="text-muted-foreground text-xs leading-relaxed">
              {{ task.legacyPull.scheduled ? '定时服务发起' : '管理员手动发起' }}{{ task.legacyPull.reopened ? ' · 管理员已重试' : '' }}
              · 最近成功同步：{{ task.legacyPull.lastSuccessAt ? dated(task.legacyPull.lastSuccessAt) : '暂无' }}
            </p>
            <div v-if="task.state === 'done' && task.legacyEnterprisePull" class="flex flex-col gap-1">
              <p class="text-foreground font-medium">
                {{ task.legacyEnterprisePull.updated === 0
                  ? '同步已完成，本次无企业资料变更。'
                  : task.legacyPull.reopened
                    ? `同步已完成，累计更新企业资料 ${task.legacyEnterprisePull.updated} 次。`
                    : `同步已完成，共更新 ${task.legacyEnterprisePull.updated} 家企业基本资料。` }}
              </p>
              <p v-if="task.legacyEnterprisePull.updated === 0" class="text-muted-foreground text-xs leading-relaxed">
                <template v-if="task.legacyEnterprisePull.pending > 0 || task.legacyEnterprisePull.fieldIssues > 0">
                  {{ [
                    task.legacyEnterprisePull.pending > 0 ? `${task.legacyEnterprisePull.pending} 条源记录身份待核` : '',
                    task.legacyEnterprisePull.fieldIssues > 0 ? `${task.legacyEnterprisePull.fieldIssues} 家企业存在资料异常（已保留本地原值）` : '',
                  ].filter(Boolean).join('，') }}。
                </template>
                <template v-else>全部匹配企业的已核准基本资料均与旧源一致。</template>
              </p>
            </div>

            <div
              v-else-if="(task.state === 'failed' || task.state === 'cancelled') && task.legacyEnterprisePull"
              class="border-warning-border bg-warning-bg text-warning rounded-md border px-3 py-2 text-xs leading-relaxed"
            >
              任务已{{ task.state === 'cancelled' ? '取消' : '中断' }}，以下已提交批次仍保留在企业基础库（不回滚）。
            </div>

            <p v-else-if="task.state === 'failed' || task.state === 'cancelled'" class="text-muted-foreground text-xs leading-relaxed">
              任务在提交任何批次前已{{ task.state === 'cancelled' ? '取消' : '失败' }}，企业基础库未发生变更。
            </p>

            <dl v-if="task.legacyEnterprisePull" class="grid grid-cols-2 gap-x-4 gap-y-2.5">
              <div class="flex flex-col gap-0.5">
                <dt class="text-muted-foreground text-xs">已处理源记录</dt>
                <dd class="text-foreground font-medium tabular-nums">
                  {{ task.progress.total === null ? `${task.progress.done} 条` : `${task.progress.done} / ${task.progress.total} 条` }}
                </dd>
              </div>
              <div class="flex flex-col gap-0.5">
                <dt class="text-muted-foreground text-xs">{{ task.legacyPull.reopened ? '累计更新' : '更新企业' }}</dt>
                <dd class="text-foreground font-semibold tabular-nums">{{ task.legacyEnterprisePull.updated }} {{ task.legacyPull.reopened ? '次' : '家' }}</dd>
              </div>
              <div class="flex flex-col gap-0.5">
                <dt class="text-muted-foreground text-xs">身份待核</dt>
                <dd class="text-foreground tabular-nums">{{ task.legacyEnterprisePull.pending }} 条</dd>
              </div>
              <div class="flex flex-col gap-0.5">
                <dt class="text-muted-foreground text-xs">资料异常</dt>
                <dd class="tabular-nums" :class="task.legacyEnterprisePull.fieldIssues > 0 ? 'text-warning font-medium' : 'text-foreground'">
                  {{ task.legacyEnterprisePull.fieldIssues }} 家
                </dd>
              </div>
            </dl>

            <div v-if="task.legacyEnterprisePull" class="border-border-secondary flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs">
              <span class="text-muted-foreground">
                最后提交时间：<time :datetime="task.legacyEnterprisePull.committedAt" class="text-foreground tabular-nums">{{ dated(task.legacyEnterprisePull.committedAt) }}</time>
              </span>
              <NuxtLink to="/enterprise-library" class="text-primary font-medium underline underline-offset-4">
                前往企业基础库查看
              </NuxtLink>
            </div>
          </section>
        </template>
        <template #actions="{ task, current, refresh: refreshDetail }">
          <template v-if="task.export">
            <Button :disabled="!current || downloading || !task.export.canDownload" @click="downloadExport(task, refreshDetail)">{{ downloading ? '校验下载中…' : '下载 Excel' }}</Button>
            <Button variant="outline" :disabled="!current || submitting || !task.export.canRegenerate || !task.export.titleCode || !!exportDisabledReason(task.export.titleCode as TaskExportTitle)" @click="regenerate(task)">重新生成</Button>
            <Button v-if="discoveryFailed" variant="outline" :disabled="discovering" @click="discoverExports">重新发现导出能力</Button>
          </template>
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
        <template #content="{ task, exportSummary }">
          <!-- 产物说明与它的禁用原因同属详情卡，不另起标题层级。 -->
          <div v-if="exportSummary" data-testid="export-artifact" class="flex min-w-0 flex-col gap-2">
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
              <span class="text-foreground font-medium">{{ exportSummary.artifact ? availabilityLabels[exportSummary.artifact.availability] : '尚无可下载的完整产物' }}</span>
              <span v-if="exportSummary.artifact" class="text-muted-foreground break-all">{{ exportSummary.artifact.filename }} · 保留至 {{ dated(exportSummary.artifact.expiresAt) }}</span>
            </div>
            <!-- Disabled actions explain themselves here, next to the controls. -->
            <div class="flex flex-col gap-1" data-testid="export-actions">
              <p v-if="downloadReason(task)" class="text-muted-foreground text-sm">下载 Excel：{{ downloadReason(task) }}</p>
              <p v-if="regenerateReason(task)" class="text-muted-foreground text-sm">重新生成：{{ regenerateReason(task) }}</p>
            </div>
          </div>
        </template>
        </RosterTaskDetail>
      </div>
    </DetailDrawer>

  </WorkspacePage>
</template>
