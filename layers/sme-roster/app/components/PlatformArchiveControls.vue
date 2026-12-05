<script setup lang="ts">
import TableToolbar from '#core/app/components/TableToolbar.vue'
import TableSortSettings from '#core/app/components/TableSortSettings.vue'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import type { useArchiveTable } from '../composables/useArchiveTable'
import type { ArchiveSort } from '../../lib/platform/archive-columns'

defineProps<{ table: ReturnType<typeof useArchiveTable>['table']['value'] }>()
const sorts = defineModel<ArchiveSort[]>({ required: true })
</script>

<template>
  <TableToolbar>
    <template #filters><slot name="filters" /></template>
    <template #sort><TableSortSettings v-model="sorts" :labels="table.labels" /></template>
    <template #columns>
      <TableColumnSettings :user="table.user.value" :order="table.order.value" :hidden="table.hidden.value" :labels="table.labels"
        @configure="table.configure" @select-user="table.selectUser" @reset="table.reset" />
    </template>
  </TableToolbar>
</template>
