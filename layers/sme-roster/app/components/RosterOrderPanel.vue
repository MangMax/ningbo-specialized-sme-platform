<script setup lang="ts" generic="Field extends keyof typeof orderLabels">
import { computed } from 'vue'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import DisclosurePanel from '#core/app/components/DisclosurePanel.vue'
import TableSortRules from '#core/app/components/TableSortRules.vue'
import { describeOrder, orderLabels, type OrderRule } from '#sme-roster/lib/roster/table-order'

defineProps<{ fields: readonly Field[] }>()
const rules = defineModel<OrderRule<Field>[]>({ required: true })
const items = computed(() => rules.value.map((rule, index) => ({
  key: rule.field,
  label: (index + 1) + '. ' + describeOrder([rule]),
  removeLabel: '移除' + orderLabels[rule.field] + '排序',
})))
</script>

<template>
  <DisclosurePanel compact :heading-level="2" title="多级排序">
    <TableSortRules v-model="rules" :fields="fields" :labels="orderLabels" />
  </DisclosurePanel>
  <ActiveFilterBar compact :items="items" aria-label="已应用的排序" clear-label="清除排序" :show-clear-min="2"
    @remove="field => rules = rules.filter(rule => rule.field !== field)" @clear="rules = []" />
</template>
