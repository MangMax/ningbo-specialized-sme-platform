<script setup lang="ts" generic="Field extends string">
import { ref, shallowRef } from 'vue'
import { ListOrdered } from '@lucide/vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import TableSortRules from '#core/app/components/TableSortRules.vue'
import { Button } from '#core/app/components/ui/button'
import type { SortRule } from '../../lib/table-sort'

defineProps<{ fields: readonly Field[], labels: Record<Field, string> }>()
const rules = defineModel<SortRule<Field>[]>({ required: true })
const draft = shallowRef<SortRule<Field>[]>([])
const open = ref(false)
function edit() {
  draft.value = [...rules.value]
  open.value = true
}
function apply() {
  rules.value = [...draft.value]
  open.value = false
}
</script>

<template>
  <Button variant="outline" size="sm" aria-label="排序" title="排序" @click="edit"><ListOrdered aria-hidden="true" />排序{{ rules.length ? ' · ' + rules.length : '' }}</Button>
  <ModalDialog v-model:open="open" title="多级排序">
    <TableSortRules v-model="draft" :fields="fields" :labels="labels" />
    <template #footer>
      <Button variant="outline" @click="open = false">取消</Button>
      <Button @click="apply">应用排序</Button>
    </template>
  </ModalDialog>
</template>
