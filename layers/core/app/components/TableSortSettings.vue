<script setup lang="ts" generic="Field extends string = string">
import { ListOrdered } from '@lucide/vue'
import { computed, ref } from 'vue'
import type { TableSort } from '../../lib/table-sort'
import TableSortRules from './TableSortRules.vue'
import ModalDialog from './ModalDialog.vue'
import { Button } from './ui/button'

const props = defineProps<{ labels: Record<string, string>; fields?: readonly Field[] }>()
const rules = defineModel<TableSort<Field>[]>({ required: true })
const open = ref(false)
const fields = computed(() => props.fields ?? Object.keys(props.labels) as Field[])
</script>

<template>
  <Button type="button" size="sm" variant="outline" @click="open = true">
    <ListOrdered aria-hidden="true" />排序{{ rules.length ? ' · ' + rules.length : '' }}
  </Button>
  <ModalDialog v-model:open="open" title="排序优先级">
    <TableSortRules v-model="rules" :fields="fields" :labels="labels" />
    <template #footer><Button @click="open = false">完成</Button></template>
  </ModalDialog>
</template>
