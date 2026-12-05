<script setup lang="ts" generic="Field extends string">
import { ChevronDown, ChevronUp } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import { computed, ref, useId } from 'vue'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import type { TableSort } from '../../lib/table-sort'

const props = defineProps<{ labels: Record<Field, string>; wrap?: boolean }>()
const rules = defineModel<TableSort<Field>[]>({ required: true })
const expanded = ref(false)
const stripId = useId()
const chips = computed(() => rules.value.map((rule, index) => {
  const label = props.labels[rule.field] + (rule.direction === 'asc' ? '升序' : '降序')
  return { key: rule.field, label: (index + 1) + '. ' + label, removeLabel: '移除排序：' + label }
}))
</script>

<template>
  <div v-if="rules.length" class="flex min-w-0 items-start gap-1">
    <ActiveFilterBar :id="stripId" class="min-w-0" :compact="!wrap && !expanded" :items="chips" aria-label="已应用的排序" clear-label="清除排序" :show-clear-min="2"
      @remove="key => rules = rules.filter(rule => rule.field !== key)" @clear="rules = []" />
    <Button v-if="!wrap && rules.length > 1" type="button" size="xs" variant="ghost" class="shrink-0 text-muted-foreground sm:hidden"
      :aria-controls="stripId" :aria-expanded="expanded" :aria-label="(expanded ? '收起' : '展开全部') + ' ' + rules.length + ' 级排序'"
      @click="expanded = !expanded">{{ expanded ? '收起' : '展开' }} {{ rules.length }} 级<component :is="expanded ? ChevronUp : ChevronDown" aria-hidden="true" /></Button>
  </div>
</template>
