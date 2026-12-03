<script setup lang="ts" generic="Field extends string">
import { computed, ref, shallowRef } from 'vue'
import { ListOrdered } from '@lucide/vue'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import TableSortRules from '#core/app/components/TableSortRules.vue'
import { Button } from '#core/app/components/ui/button'
import type { SortRule } from '../../lib/table-sort'

const props = defineProps<{ fields: readonly Field[], labels: Record<Field, string> }>()
const rules = defineModel<SortRule<Field>[]>({ required: true })
const draft = shallowRef<SortRule<Field>[]>([])
const open = ref(false)
const chips = computed(() => rules.value.map((rule, index) => {
  const label = props.labels[rule.field] + (rule.direction === 'asc' ? '升序' : '降序')
  return { key: rule.field, label: (index + 1) + '. ' + label, removeLabel: '移除排序：' + label }
}))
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
  <Button variant="outline" size="sm" @click="edit"><ListOrdered aria-hidden="true" />排序</Button>
  <ModalDialog v-model:open="open" title="多级排序">
    <TableSortRules v-model="draft" :fields="fields" :labels="labels" />
    <template #footer>
      <Button variant="outline" @click="open = false">取消</Button>
      <Button @click="apply">应用排序</Button>
    </template>
  </ModalDialog>
  <ActiveFilterBar compact :items="chips" aria-label="已应用的排序" clear-label="清除排序" :show-clear-min="2"
    @remove="key => rules = rules.filter(rule => rule.field !== key)" @clear="rules = []" />
</template>
