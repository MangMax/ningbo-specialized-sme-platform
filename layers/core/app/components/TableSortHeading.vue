<script setup lang="ts" generic="Field extends string">
import { Button } from '#core/app/components/ui/button'
import { computed } from 'vue'
import { ArrowDown, ArrowDownUp, ArrowUp } from '@lucide/vue'
import type { TableSort } from '../../lib/table-sort'

const props = defineProps<{ field: Field, label: string, shortLabel?: string, rules: TableSort<Field>[] }>()
defineEmits<{ sort: [] }>()
const index = computed(() => props.rules.findIndex(rule => rule.field === props.field))
const direction = computed(() => props.rules[index.value]?.direction)
</script>

<template>
  <Button type="button" variant="ghost" size="xs" class="-mx-1 h-7 gap-1 px-1 text-inherit has-[>svg]:px-1"
    :aria-label="`按${label}排序`" :aria-description="direction ? `第 ${index + 1} 优先级，${direction === 'asc' ? '升序' : '降序'}` : undefined" @click="$emit('sort')">
    {{ shortLabel ?? label }}
    <component :is="direction === 'desc' ? ArrowDown : direction === 'asc' ? ArrowUp : ArrowDownUp"
      class="size-3.5 shrink-0" aria-hidden="true" />
    <span v-if="rules.length > 1 && index >= 0" class="text-xs tabular-nums">{{ index + 1 }}</span>
  </Button>
</template>
