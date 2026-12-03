<script setup lang="ts" generic="Field extends string">
import { computed } from 'vue'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import type { TableSort } from '../../lib/table-sort'

const props = defineProps<{ labels: Record<Field, string> }>()
const rules = defineModel<TableSort<Field>[]>({ required: true })
const chips = computed(() => rules.value.map((rule, index) => {
  const label = props.labels[rule.field] + (rule.direction === 'asc' ? '升序' : '降序')
  return { key: rule.field, label: (index + 1) + '. ' + label, removeLabel: '移除排序：' + label }
}))
</script>

<template>
  <ActiveFilterBar compact :items="chips" aria-label="已应用的排序" clear-label="清除排序" :show-clear-min="2"
    @remove="key => rules = rules.filter(rule => rule.field !== key)" @clear="rules = []" />
</template>
