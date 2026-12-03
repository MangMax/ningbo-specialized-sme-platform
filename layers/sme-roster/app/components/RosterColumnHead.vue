<script setup lang="ts">
import { computed } from 'vue'
import { ArrowDown, ArrowDownUp, ArrowUp } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import { TableHead } from '#core/app/components/ui/table'
import type { OrderRule } from '#sme-roster/lib/roster/table-order'

const props = defineProps<{ label: string; field: string; rules: OrderRule<string>[]; sortable?: boolean }>()
defineEmits<{ sort: [] }>()
const priority = computed(() => props.rules.findIndex(rule => rule.field === props.field))
</script>

<template>
  <TableHead :aria-sort="priority === 0 ? (rules[0]?.direction === 'asc' ? 'ascending' : 'descending') : undefined">
    <Button v-if="sortable" variant="ghost" size="sm" class="h-auto max-w-full justify-start whitespace-normal px-0 text-left" @click="$emit('sort')">
      {{ label }}
      <component :is="priority < 0 ? ArrowDownUp : rules[priority]?.direction === 'asc' ? ArrowUp : ArrowDown"
        aria-hidden="true" class="size-3.5 shrink-0" />
      <span v-if="priority >= 0 && rules.length > 1" class="text-xs tabular-nums">{{ priority + 1 }}</span>
    </Button>
    <template v-else>{{ label }}</template>
  </TableHead>
</template>
