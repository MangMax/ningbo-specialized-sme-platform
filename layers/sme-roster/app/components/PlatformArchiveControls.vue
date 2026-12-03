<script setup lang="ts">
import { ref } from 'vue'
import { ArrowDownUp } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import TableSortRules from '#core/app/components/TableSortRules.vue'
import type { useArchiveTable } from '../composables/useArchiveTable'
import type { ArchiveSort } from '../../lib/platform/archive-columns'

defineProps<{ table: ReturnType<typeof useArchiveTable>['table']['value'] }>()
const sorts = defineModel<ArchiveSort[]>({ required: true })
const open = ref(false)
</script>

<template>
  <Button variant="outline" size="sm" @click="open = true"><ArrowDownUp />排序{{ sorts.length ? '（' + sorts.length + '）' : '' }}</Button>
  <TableColumnSettings :user="table.user.value" :order="table.order.value" :hidden="table.hidden.value" :labels="table.labels"
    @configure="table.configure" @select-user="table.selectUser" @reset="table.reset" />
  <ModalDialog v-model:open="open" title="排序优先级" size="md">
    <TableSortRules v-model="sorts" :fields="table.fields" :labels="table.labels" />
    <template #footer><Button @click="open = false">完成</Button></template>
  </ModalDialog>
</template>
