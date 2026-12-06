<script setup lang="ts">
import TableToolbar from '#core/app/components/TableToolbar.vue'
import TableSortHeading from '#core/app/components/TableSortHeading.vue'
import TableActiveSorts from '#core/app/components/TableActiveSorts.vue'
import { primaryAriaSort, toggleTableSort } from '#core/lib/table-sort'
import type { TableSort } from '#core/lib/table-sort'
import TableSortSettings from '../TableSortSettings.vue'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import { computed } from 'vue'
import { ChevronRight } from '@lucide/vue'
import { TASK_STATES, type TaskList, type TaskSummary } from '../../../lib/task-center'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription } from '../ui/empty'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/table'
import DataTableCard from '../DataTableCard.vue'
import TableFailureState from '../TableFailureState.vue'
import TableLoadingStatus from '../TableLoadingStatus.vue'
import TablePagination from '../TablePagination.vue'
import TaskProgress from './TaskProgress.vue'

defineProps<{
  sorts: TableSort[]
  displayedSorts: TableSort[]
  sortLabels: Record<string, string>
  rows: TaskSummary[]
  data?: TaskList | null
  page: number
  pageSize: number
  loading: boolean
  failed: boolean
  error?: unknown
  stale: boolean
  failureDescription: string
  dated: (iso: string | null | undefined) => string
}>()

defineEmits<{
  sort: [rules: TableSort[]]
  reload: []
  openDetail: [id: string]
  page: [page: number]
  pageSize: [size: number]
}>()

defineSlots<{ status(props: { row: TaskSummary }): unknown; toolbar?(): unknown; filters?(): unknown; actions?(): unknown; conditions?(): unknown }>()

function taskStateVariant(state: TaskSummary['state']) {
  if (state === 'done') return 'success'
  if (state === 'running' || state === 'queued') return 'info'
  if (state === 'failed') return 'error'
  return 'warning'
}
const columnLabels: Record<string, string> = {
  kind: '类型 / 任务编号',
  state: '状态',
  progress: '阶段进度',
  createdAt: '创建时间',
}
const fields = Object.keys(columnLabels)
const { visible, user, order, hidden, configure, selectUser, reset } = useTableColumns('tasks', fields)
const customColumns = computed(() => visible.value.join() !== fields.join())
</script>

<template>
  <DataTableCard filter-scroll toolbar-label="任务列表筛选与操作">
    <template #toolbar>
      <slot name="toolbar" />
      <TableToolbar data-testid="task-filters">
        <template #filters>
          <slot name="filters" />
        </template>
        <template #sort>
          <TableSortSettings :model-value="sorts" :labels="sortLabels" @update:model-value="$emit('sort', $event)" />
        </template>
        <template #columns>
          <TableColumnSettings :user="user" :order="order" :hidden="hidden" :labels="columnLabels" @configure="configure" @select-user="selectUser" @reset="reset" />
        </template>
        <template #actions>
          <slot name="actions" />
        </template>
      </TableToolbar>
      <slot name="conditions" />
      <TableActiveSorts :model-value="sorts" :labels="sortLabels" @update:model-value="$emit('sort', $event)" />
    </template>

    <TableLoadingStatus :loading="loading" kind="files" label="正在读取后台任务…" />
    <TableFailureState v-if="failed" :error="error" title="任务列表加载失败" :compact="!!data" :pending="loading" :description="failureDescription" @retry="$emit('reload')" />
    <p v-if="stale && data && !failed" role="status" class="text-muted-foreground px-4 py-2 text-sm">正在切换筛选，暂时显示上次结果（第 {{ data.page }} 页）。</p>
    <!-- 桌面：表格；窄屏：同一份数据的摘要，状态与操作不必横向滚动 -->
    <div class="data-table-scroll" :class="customColumns ? 'block' : 'hidden sm:block'">
      <Table class="data-table">
        <TableHeader><TableRow><TableHead v-for="field in visible" :key="field" :aria-sort="primaryAriaSort(displayedSorts, field)">
          <TableSortHeading v-if="field in sortLabels" :field="field" :label="columnLabels[field]!" :rules="displayedSorts" @sort="$emit('sort', toggleTableSort(sorts, field))" />
          <template v-else>{{ columnLabels[field] }}</template>
        </TableHead><TableHead class="table-sticky-action-head w-12 text-right"><span class="sr-only">详情</span></TableHead></TableRow></TableHeader>
        <TableBody>
          <TableRow v-for="row in rows" :key="row.id" :data-task-row="row.id">
            <template v-for="field in visible" :key="field">
              <TableCell v-if="field === 'kind'"><div class="flex flex-col gap-1"><Button variant="link" size="xs" type="button" class="h-auto max-w-full justify-start px-0 text-left text-foreground whitespace-normal wrap-anywhere hover:text-primary" @click="$emit('openDetail', row.id)">{{ row.label }}</Button><span class="text-muted-foreground font-mono text-xs break-all">{{ row.id }}</span><span v-if="row.error" class="text-destructive max-w-xs text-xs">{{ row.error }}</span></div></TableCell>
              <TableCell v-else-if="field === 'state'"><div class="flex flex-col items-start gap-1"><Badge :variant="taskStateVariant(row.state)" class="whitespace-nowrap">{{ TASK_STATES[row.state] ?? row.state }}</Badge><slot name="status" :row="row" /></div></TableCell>
              <TableCell v-else-if="field === 'progress'"><TaskProgress v-if="row.progress?.stage" :progress="row.progress" /></TableCell>
              <TableCell v-else-if="field === 'createdAt'" class="text-muted-foreground text-xs"><time v-if="row.createdAt" :datetime="row.createdAt">{{ dated(row.createdAt) }}</time></TableCell>
            </template>
            <TableCell class="table-sticky-action-cell text-right"><Button variant="ghost" size="icon-sm" class="text-muted-foreground hover:text-foreground size-7" data-row-action :aria-label="`查看 ${row.label} ${row.id}`" @click="$emit('openDetail', row.id)"><ChevronRight class="size-4" aria-hidden="true" /></Button></TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
    <ul v-if="rows.length && !customColumns" class="data-table-scroll flex flex-col divide-y sm:hidden" aria-label="任务列表">
      <li v-for="row in rows" :key="row.id" :data-task-row="row.id" class="flex min-w-0 flex-col gap-2 p-3" data-testid="task-card">
        <div class="flex items-start justify-between gap-3">
          <div class="flex min-w-0 flex-col gap-1">
            <span class="font-medium break-words">{{ row.label }}</span>
            <span class="text-muted-foreground font-mono text-xs break-all">{{ row.id }}</span>
          </div>
          <Button variant="outline" size="sm" class="min-h-11 shrink-0" data-row-action :aria-label="`查看 ${row.label} ${row.id}`" @click="$emit('openDetail', row.id)">查看</Button>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Badge :variant="taskStateVariant(row.state)" class="whitespace-nowrap">{{ TASK_STATES[row.state] ?? row.state }}</Badge>
          <slot name="status" :row="row" />
          <TaskProgress v-if="row.progress?.stage" :progress="row.progress" inline />
          <time v-if="row.createdAt" :datetime="row.createdAt" class="text-muted-foreground text-xs">{{ dated(row.createdAt) }}</time>
        </div>
        <p v-if="row.error" class="text-destructive text-xs">{{ row.error }}</p>
      </li>
    </ul>
    <Empty v-if="!loading && !failed && !rows.length"><EmptyHeader><EmptyTitle>暂无任务</EmptyTitle><EmptyDescription>当前分类和状态没有任务记录。</EmptyDescription></EmptyHeader></Empty>

    <template #footer>
      <TablePagination in-card :page="data?.page ?? page" :page-size="data?.pageSize ?? pageSize" :total="data?.total ?? 0" unit="个任务" :loading="loading || stale" @update:page="$emit('page', $event)" @update:page-size="$emit('pageSize', $event)" />
    </template>
  </DataTableCard>
</template>
