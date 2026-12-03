<script setup lang="ts" generic="Field extends string">
import { computed } from 'vue'
import { ArrowDown, ArrowDownUp, ArrowUp } from '@lucide/vue'
import type { SortRule } from '../../lib/table-sort'

const props = defineProps<{ field: Field, label: string, rules: SortRule<Field>[] }>()
defineEmits<{ sort: [] }>()
const index = computed(() => props.rules.findIndex(rule => rule.field === props.field))
const direction = computed(() => props.rules[index.value]?.direction)
</script>

<template>
  <button type="button" class="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap hover:underline"
    :aria-label="`按${label}排序`" @click="$emit('sort')">
    {{ label }}
    <component :is="direction === 'desc' ? ArrowDown : direction === 'asc' ? ArrowUp : ArrowDownUp"
      class="size-3.5 shrink-0" aria-hidden="true" />
    <span v-if="rules.length > 1 && index >= 0" class="text-xs tabular-nums">{{ index + 1 }}</span>
  </button>
</template>
