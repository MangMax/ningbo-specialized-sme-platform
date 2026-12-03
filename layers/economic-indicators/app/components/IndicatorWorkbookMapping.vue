<script setup lang="ts">
import SingleSelectFilter from '#core/app/components/SingleSelectFilter.vue'
import { Input } from '#core/app/components/ui/input'
import { Field, FieldLabel } from '#core/app/components/ui/field'
import type { WorkbookColumn, WorkbookMapping } from '../../lib/workbook'
import { metrics, metricLabels } from '../../lib/metrics'
const props = defineProps<{ columns: WorkbookColumn[]; mapping: NonNullable<WorkbookMapping['columns']>; disabled: boolean }>()
const emit = defineEmits<{ update: [mapping: NonNullable<WorkbookMapping['columns']>] }>()
const choices = [...metrics.map(value => ({ value, label: metricLabels[value] })), { value: 'skip', label: '跳过此列' }]
function update(column: string, key: 'metric' | 'year' | 'unit', raw: string | number) {
  const patch = { ...props.mapping[column] }
  if (!raw || raw === 'all') delete patch[key]
  else Object.assign(patch, { [key]: key === 'year' ? Number(raw) : raw })
  emit('update', { ...props.mapping, [column]: patch })
}
</script>
<template>
  <section class="space-y-2">
    <h2 class="text-base font-medium">列映射</h2>
    <div v-for="col in columns" :key="col.column" class="space-y-2 border-t py-3">
      <p class="text-sm font-medium">{{ col.column }} 列 · {{ col.header }}</p>
      <div class="grid gap-2 sm:grid-cols-3">
        <Field><FieldLabel>指标</FieldLabel><SingleSelectFilter :model-value="mapping[col.column]?.metric ?? col.metric ?? ''" :options="choices" placeholder="请选择" :ariaLabel="col.column + ' 列指标'" :disabled="disabled" @update:model-value="update(col.column, 'metric', $event)" /></Field>
        <Field><FieldLabel :for="'year-' + col.column">年度</FieldLabel><Input :id="'year-' + col.column" type="number" :disabled="disabled" :model-value="mapping[col.column]?.year ?? col.year ?? ''" @update:model-value="update(col.column, 'year', $event)" /></Field>
        <Field><FieldLabel :for="'unit-' + col.column">单位</FieldLabel><Input :id="'unit-' + col.column" :disabled="disabled" :model-value="mapping[col.column]?.unit ?? col.unit" @update:model-value="update(col.column, 'unit', $event)" /></Field>
      </div>
    </div>
  </section>
</template>
