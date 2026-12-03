<script setup lang="ts">
import { ref } from 'vue'
import { SlidersHorizontal } from '@lucide/vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import { Button } from '#core/app/components/ui/button'
import { Input } from '#core/app/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { comparisonUnit, valueKinds, type IndicatorFilters } from '../../lib/adopted-list'
import { metricLabels, metrics, type Metric } from '../../lib/metrics'

const props = defineProps<{ filters: IndicatorFilters }>()
const emit = defineEmits<{ apply: [filters: IndicatorFilters] }>()
const open = ref(false)
const draft = ref<IndicatorFilters>({})
function edit() {
  draft.value = { ...props.filters }
  open.value = true
}
function changeMetric(metric: Metric | 'all') {
  draft.value.metric = metric === 'all' ? undefined : metric
  draft.value.min = draft.value.max = undefined
}
function apply() {
  const { name, year, metric, basis, kind, min, max } = draft.value
  emit('apply', { name: name?.trim() || undefined, year: Number(year) || undefined, metric, basis: basis?.trim() || undefined,
    kind, min: min?.trim() || undefined, max: max?.trim() || undefined })
  open.value = false
}
</script>

<template>
  <Button size="sm" variant="outline" @click="edit"><SlidersHorizontal />筛选</Button>
  <ModalDialog v-model:open="open" title="筛选已采用指标">
    <form id="adopted-filter-form" class="grid gap-3 sm:grid-cols-2" @submit.prevent="apply">
      <label class="space-y-1 text-sm">企业名称<Input v-model="draft.name" placeholder="包含文字" maxlength="500" /></label>
      <label class="space-y-1 text-sm">指标
        <Select :model-value="draft.metric ?? 'all'" @update:model-value="changeMetric($event as Metric | 'all')"><SelectTrigger aria-label="筛选指标" class="w-full"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">全部指标</SelectItem><SelectItem v-for="key in metrics" :key="key" :value="key">{{ metricLabels[key] }}</SelectItem></SelectContent></Select>
      </label>
      <label class="space-y-1 text-sm">数据年度<Input v-model="draft.year" type="number" min="1000" max="9999" placeholder="全部年度" /></label>
      <label class="space-y-1 text-sm">统计口径<Input v-model="draft.basis" placeholder="完整口径名称" maxlength="500" /></label>
      <label class="space-y-1 text-sm sm:col-span-2">值类型
        <Select :model-value="draft.kind ?? 'all'" @update:model-value="draft.kind = $event === 'all' ? undefined : $event as IndicatorFilters['kind']"><SelectTrigger aria-label="值类型" class="w-full"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="all">全部类型</SelectItem><SelectItem v-for="(label, key) in valueKinds" :key="key" :value="key">{{ label }}</SelectItem></SelectContent></Select>
      </label>
      <template v-if="draft.metric">
        <label class="space-y-1 text-sm">下限（{{ comparisonUnit(draft.metric) }}，含）<Input v-model="draft.min" inputmode="decimal" maxlength="100" pattern="-?[0-9]+(\.[0-9]+)?" /></label>
        <label class="space-y-1 text-sm">上限（{{ comparisonUnit(draft.metric) }}，含）<Input v-model="draft.max" inputmode="decimal" maxlength="100" pattern="-?[0-9]+(\.[0-9]+)?" /></label>
        <p class="text-xs text-muted-foreground sm:col-span-2">区间值须整体满足所填边界。</p>
      </template>
    </form>
    <template #footer><Button variant="outline" @click="open = false">取消</Button><Button form="adopted-filter-form" type="submit">应用筛选</Button></template>
  </ModalDialog>
</template>
