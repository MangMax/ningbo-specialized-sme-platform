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
const idAttribute = computed(() => props.view === 'records' ? 'data-record-id' : 'data-relation-id')
const priority = computed(() => new Map(props.sorts?.map((rule, index) => [rule.field, { ...rule, rank: index + 1 }])))
</script>

<template>
  <div class="data-table-scroll hidden sm:block">
    <Table class="data-table w-full" :aria-label="label">
      <TableHeader><TableRow>
        <TableHead v-for="field in visible" :key="field" class="whitespace-nowrap"
          :aria-sort="priority.get(field)?.rank === 1 ? (priority.get(field)?.direction === 'asc' ? 'ascending' : 'descending') : undefined">
          <button type="button" class="inline-flex items-center gap-1 py-1" :disabled="disabled" @click="emit('sort', field)">
            {{ labels[field] }} <span v-if="priority.has(field)">{{ priority.get(field)?.rank }}{{ priority.get(field)?.direction === 'asc' ? '↑' : '↓' }}</span><ArrowDownUp v-else class="size-3 text-muted-foreground" />
          </button>
        </TableHead>
        <TableHead class="table-sticky-action-head text-right"><span class="sr-only">{{ view === 'records' ? '详情' : '查询证据' }}</span></TableHead>
      </TableRow></TableHeader>
      <TableBody><TableRow v-for="row in rows" :key="rowId(row)" :data-testid="testId + '-row'" :[idAttribute]="rowId(row)">
        <TableCell v-for="field in visible" :key="field" class="max-w-72 min-w-20 whitespace-normal wrap-anywhere"><slot :name="field" :row="row" :card="false" /></TableCell>
        <TableCell class="table-sticky-action-cell text-right"><slot name="action" :row="row" /></TableCell>
      </TableRow></TableBody>
    </Table>
  </div>
  <ul class="data-table-scroll flex flex-col divide-y sm:hidden" :aria-label="label + '列表'">
    <li v-for="row in rows" :key="rowId(row)" :data-testid="testId + '-card'" :[idAttribute]="rowId(row)" class="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 p-3">
      <div v-for="field in visible" :key="field" class="min-w-0 wrap-anywhere text-sm" :class="{ 'col-span-2': field === 'enterprise' || field === 'nameRaw' }">
        <span class="text-muted-foreground block text-xs">{{ labels[field] }}</span><slot :name="field" :row="row" :card="true" />
      </div>
      <div class="col-span-2 justify-self-end"><slot name="action" :row="row" /></div>
    </li>
  </ul>
</template>
