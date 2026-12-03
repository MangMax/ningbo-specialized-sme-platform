<script setup lang="ts" generic="Row">
import { computed } from 'vue'
import { ArrowDownUp } from '@lucide/vue'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import { archiveColumns, type ArchiveSource, type ArchiveView, type ArchiveSort } from '../../lib/platform/archive-columns'
const props = defineProps<{
  source: ArchiveSource; view: ArchiveView; rows: Row[]; rowId: (row: Row) => number
  label: string; testId: string; columns?: string[]; sorts?: ArchiveSort[]; disabled?: boolean
}>()
const emit = defineEmits<{ sort: [field: string] }>()
const labels = computed(() => archiveColumns(props.source, props.view))
const visible = computed(() => props.columns ?? Object.keys(labels.value))
// Keep identifiers and timestamps legible as the user hides or reorders columns.
const columnWidths: Record<string, number> = {
  enterprise: 208, nameRaw: 208, relationId: 152, reason: 176, capturedAt: 154, appliedAt: 154,
  validityDateRaw: 166, titleRaw: 140, status: 108,
}
const columnWidth = (field: string) => columnWidths[field] ?? 96
const minWidth = computed(() => visible.value.reduce((sum, field) => sum + columnWidth(field), props.view === 'records' ? 72 : 108))
const idAttribute = computed(() => props.view === 'records' ? 'data-record-id' : 'data-relation-id')
const priority = computed(() => new Map(props.sorts?.map((rule, index) => [rule.field, { ...rule, rank: index + 1 }])))
</script>

<template>
  <div class="data-table-scroll hidden sm:block" :style="{ '--archive-min-width': minWidth + 'px' }">
    <Table class="data-table w-full min-w-(--archive-min-width)" :aria-label="label">
      <TableHeader><TableRow>
        <TableHead v-for="field in visible" :key="field" class="whitespace-nowrap" :style="{ minWidth: columnWidth(field) + 'px' }"
          :aria-sort="priority.get(field)?.rank === 1 ? (priority.get(field)?.direction === 'asc' ? 'ascending' : 'descending') : undefined">
          <button type="button" class="inline-flex items-center gap-1 rounded-sm py-1 focus-visible:outline-2 focus-visible:outline-ring" :disabled="disabled" @click="emit('sort', field)">
            {{ labels[field] }} <span v-if="priority.has(field)">{{ priority.get(field)?.rank }}{{ priority.get(field)?.direction === 'asc' ? '↑' : '↓' }}</span><ArrowDownUp v-else class="size-3 text-muted-foreground" />
          </button>
        </TableHead>
        <TableHead class="table-sticky-action-head text-right"><span class="sr-only">{{ view === 'records' ? '详情' : '查询证据' }}</span></TableHead>
      </TableRow></TableHeader>
      <TableBody><TableRow v-for="row in rows" :key="rowId(row)" :data-testid="testId + '-row'" :[idAttribute]="rowId(row)">
        <TableCell v-for="field in visible" :key="field" class="max-w-72 whitespace-normal break-normal" :class="{ 'whitespace-nowrap tabular-nums': ['capturedAt', 'appliedAt', 'validityDateRaw'].includes(field) }"><slot :name="field" :row="row" :card="false" /></TableCell>
        <TableCell class="table-sticky-action-cell text-right"><slot name="action" :row="row" /></TableCell>
      </TableRow></TableBody>
    </Table>
  </div>
  <ul class="data-table-scroll flex flex-col divide-y sm:hidden" :aria-label="label + '列表'">
    <li v-for="row in rows" :key="rowId(row)" :data-testid="testId + '-card'" :[idAttribute]="rowId(row)" class="grid min-w-0 grid-cols-2 content-start items-start gap-x-3 gap-y-1.5 p-3">
      <div v-for="field in visible" :key="field" class="min-w-0 wrap-anywhere text-sm" :class="{ 'col-span-2': field === visible[0] && (field === 'enterprise' || field === 'nameRaw') }">
        <span class="text-muted-foreground block text-xs">{{ labels[field] }}</span><slot :name="field" :row="row" :card="true" />
      </div>
      <div class="col-span-2 justify-self-end"><slot name="action" :row="row" /></div>
    </li>
  </ul>
</template>
