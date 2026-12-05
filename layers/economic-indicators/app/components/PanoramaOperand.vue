<script setup lang="ts">
import { computed } from 'vue'
import { Input } from '#core/app/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { metricLabels, metrics, type Metric } from '../../lib/metrics'
import { labels, panoramaYears } from '../../lib/panorama'
import type { CalculationStep, Operand } from '../../lib/panorama-calculation'

const props = defineProps<{ label: string; year: number; steps: CalculationStep[]; text?: boolean; numbers?: boolean }>()
const model = defineModel<Operand>({ required: true })
const identities = ['name', 'uscc', 'district'] as const
const choice = computed(() => {
  const op = model.value
  if (op.kind === 'metric') return op.metric
  if (op.kind === 'step') return 'step-' + op.id
  if (op.kind === 'identity') return op.field
  return op.kind
})
const selectedLabel = computed(() => {
  const op = model.value
  switch (op.kind) {
    case 'metric': return metricLabels[op.metric]
    case 'identity': return labels[op.field]
    case 'step': {
      const index = props.steps.findIndex(step => step.id === op.id)
      return index < 0 ? '请重选步骤' : '步骤 ' + (index + 1) + ' 的结果'
    }
    case 'number': return '数值'
    case 'percent': return '百分比'
    case 'text': return '文本值'
  }
})
const years = computed(() => {
  const options = panoramaYears(props.year)
  const op = model.value
  if (op.kind === 'metric' && !options.includes(op.year)) options.push(op.year)
  return options.sort((a, b) => a - b)
})
function choose(v: string) {
  const op = model.value
  if (v.startsWith('step-')) model.value = { kind: 'step', id: Number(v.slice(5)) }
  else if (v === 'number' || v === 'percent' || v === 'text') model.value = { kind: v, value: 'value' in op ? op.value : '' }
  else if (identities.includes(v as typeof identities[number])) model.value = { kind: 'identity', field: v as typeof identities[number] }
  else model.value = { kind: 'metric', metric: v as Metric, year: op.kind === 'metric' ? op.year : props.year - 1 }
}
</script>

<template>
  <div class="grid min-w-0 gap-1.5">
    <Select :model-value="choice" @update:model-value="v => choose(String(v))">
      <SelectTrigger class="w-full min-w-0" :aria-label="label"><SelectValue>{{ selectedLabel }}</SelectValue></SelectTrigger>
      <SelectContent>
        <template v-if="numbers !== false">
          <SelectGroup v-if="steps.length"><SelectLabel>已有计算</SelectLabel>
            <SelectItem v-for="(s, i) in steps" :key="s.id" :value="'step-' + s.id">步骤 {{ i + 1 }} 的结果</SelectItem>
          </SelectGroup>
          <SelectGroup><SelectLabel>年度指标</SelectLabel>
            <SelectItem v-for="m in metrics" :key="m" :value="m">{{ metricLabels[m] }}</SelectItem>
          </SelectGroup>
          <SelectGroup><SelectLabel>常量</SelectLabel>
            <SelectItem value="number">数值</SelectItem><SelectItem value="percent">百分比（折算为比值）</SelectItem>
          </SelectGroup>
        </template>
        <SelectGroup v-if="text"><SelectLabel>文本</SelectLabel>
          <SelectItem v-for="field in identities" :key="field" :value="field">{{ labels[field] }}</SelectItem>
          <SelectItem value="text">文本值</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
    <Select v-if="model.kind === 'metric'" :model-value="String(model.year)"
      @update:model-value="v => { if (model.kind === 'metric') model = { ...model, year: Number(v) } }">
      <SelectTrigger class="w-full" :aria-label="label + '年度'"><SelectValue>{{ model.year }} 年</SelectValue></SelectTrigger>
      <SelectContent><SelectItem v-for="y in years" :key="y" :value="String(y)">{{ y }} 年</SelectItem></SelectContent>
    </Select>
    <div v-else-if="'value' in model" class="flex items-center gap-1">
      <Input :model-value="model.value" :inputmode="model.kind === 'text' ? 'text' : 'decimal'" :aria-label="label + '输入值'"
        :placeholder="model.kind === 'text' ? '输入文本' : '输入数值'" @update:model-value="v => { if ('value' in model) model = { ...model, value: String(v) } }" />
      <span v-if="model.kind === 'percent'" class="text-table">%</span>
    </div>
  </div>
</template>
