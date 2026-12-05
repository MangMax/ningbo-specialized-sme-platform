<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { ChevronDown, Plus, Trash2 } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import { FieldError } from '#core/app/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { calculationResult, displayPanoramaExpression, readCalculation, metricOperand, type CalculationStep, type Operand } from '../../lib/panorama-calculation'
import { labels } from '../../lib/panorama'
import PanoramaOperand from './PanoramaOperand.vue'

const props = defineProps<{ year: number; id: string; footerTarget?: string; modelValue: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string]; done: []; cancel: [] }>()
const draft = ref(readCalculation(props.modelValue, props.year))
const expandedStep = ref<number | undefined>(props.modelValue ? undefined : draft.value.steps[0]?.id)
function operandLabel(op: Operand) {
  if (op.kind === 'metric') return op.year + ' 年' + labels[op.metric]
  if (op.kind === 'identity') return labels[op.field]
  if (op.kind === 'step') {
    const index = draft.value.steps.findIndex(step => step.id === op.id)
    return index < 0 ? '待选步骤' : '步骤 ' + (index + 1)
  }
  return (op.value || '待填写') + (op.kind === 'percent' ? '%' : '')
}
const symbols: Record<string,string> = { '+': '+', '-': '−', '*': '×', '/': '÷' }
let nextId = Math.max(0, ...draft.value.steps.map(s => s.id)) + 1
const removed = ref<{ index: number; step: CalculationStep }>()
const attempted = ref(false)
const body = ref<HTMLElement>()
const errorEl = ref<HTMLElement>()
const arithmetic = { '+': '加', '-': '减', '*': '乘', '/': '除以' }
const comparisons: Record<string, string> = { '>': '大于', '>=': '大于等于', '<': '小于', '<=': '小于等于', '=': '等于', '!=': '不等于' }
const text = (op: Operand) => op.kind === 'identity' || op.kind === 'text'
const textLeft = computed(() => text(draft.value.left))
const preview = computed(() => {
  try { return { source: calculationResult(draft.value), error: '' } }
  catch (e) { return { source: '', error: e instanceof Error ? e.message : '请检查算式。' } }
})

const caption = computed(() => {
  if (preview.value.source) return displayPanoramaExpression(preview.value.source)
  // Keep the formula visible while the user is still entering a threshold.
  if ('value' in draft.value.right && !draft.value.right.value && !textLeft.value) {
    try {
      const example = calculationResult({ ...draft.value, right: { kind: 'number', value: '0' } })
      return displayPanoramaExpression(example).replace(/ 0$/, ' …')
    } catch { return '' }
  }
  return ''
})

function add() {
  const id = nextId++
  expandedStep.value = id
  const left = !textLeft.value ? { ...draft.value.left } : metricOperand(props.year - 1)
  draft.value.steps.push({ id, left, operator: '+', right: metricOperand(props.year - 1) })
  changeLeft({ kind: 'step', id })
}
function changeLeft(op: Operand) {
  draft.value.left = op
  if (text(op) && !['=', '!='].includes(draft.value.operator)) draft.value.operator = '='
  if (text(op) !== text(draft.value.right)) draft.value.right = { kind: text(op) ? 'text' : 'number', value: '' }
}
function remove(index: number) {
  const step = draft.value.steps[index]!
  removed.value = { step, index }
  draft.value.steps.splice(index, 1)
  attempted.value = true
}
function undo() {
  if (removed.value) draft.value.steps.splice(removed.value.index, 0, removed.value.step)
  removed.value = undefined
}
function finish() {
  attempted.value = true
  if (preview.value.error) { nextTick(() => errorEl.value?.focus()); return }
  emit('update:modelValue', preview.value.source)
  emit('done')
}
onMounted(() => nextTick(() => body.value?.focus()))
</script>

<template>
  <div :id="id" ref="body" tabindex="-1" class="min-w-0 space-y-4 outline-none">
    <div v-if="caption" class="break-words rounded-sm border-l-2 border-primary bg-accent px-3 py-2.5 text-sm font-medium leading-relaxed tabular-nums" aria-label="算式预览">{{ caption }}</div>
    <TransitionGroup name="condition-fold" @before-leave="el => el.setAttribute('inert', '')">
    <div v-for="(step, i) in draft.steps" :key="step.id" class="condition-fold"><div class="condition-fold-body"><div class="border-b pb-2">
      <div class="flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" class="h-auto min-h-9 min-w-0 flex-1 justify-start gap-2 px-1 text-left whitespace-normal"
          :aria-expanded="expandedStep === step.id" :aria-controls="id + '-step-' + step.id"
          @click="expandedStep = expandedStep === step.id ? undefined : step.id">
          <ChevronDown aria-hidden="true" class="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:duration-100 ease-snap" :class="expandedStep !== step.id && '-rotate-90'" />
          <span class="shrink-0 text-table font-medium">步骤 {{ i + 1 }}</span>
          <span class="min-w-0 text-table font-normal text-muted-foreground">{{ operandLabel(step.left) }} {{ symbols[step.operator] }} {{ operandLabel(step.right) }}</span>
        </Button>
        <Button type="button" size="icon-sm" variant="ghost" :aria-label="'删除步骤 ' + (i+1)" @click="remove(i)"><Trash2 aria-hidden="true" /></Button>
      </div>
      <Transition name="condition-fold">
      <div v-show="expandedStep === step.id" :inert="expandedStep !== step.id" :id="id + '-step-' + step.id" class="condition-fold"><div class="condition-fold-body"><div class="mt-2 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-1.5 sm:gap-3">
        <PanoramaOperand v-model="step.left" :year="year" :steps="draft.steps.slice(0,i)" :label="'步骤 ' + (i+1) + ' 左项'" />
        <Select v-model="step.operator"><SelectTrigger :aria-label="'步骤 ' + (i+1) + ' 运算符'"><SelectValue>{{ step.operator === '*' ? '×' : step.operator === '/' ? '÷' : step.operator }}</SelectValue></SelectTrigger>
          <SelectContent><SelectItem v-for="(name, op) in arithmetic" :key="op" :value="op">{{ name }}</SelectItem></SelectContent>
        </Select>
        <PanoramaOperand v-model="step.right" :year="year" :steps="draft.steps.slice(0,i)" :label="'步骤 ' + (i+1) + ' 右项'" />
      </div>
      </div></div>
      </Transition>
    </div></div></div>
    </TransitionGroup>
    <div class="flex items-center gap-2">
      <Button type="button" variant="outline" size="sm" @click="add"><Plus aria-hidden="true" />添加计算步骤</Button>
      <Button v-if="removed" type="button" variant="ghost" size="sm" @click="undo">撤销删除</Button>
    </div>
    <div class="space-y-2 rounded-md border bg-surface-sunken p-3">
      <div class="text-sm font-semibold">筛选计算结果</div>
      <div class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <PanoramaOperand class="max-sm:col-span-2" :model-value="draft.left" :year="year" :steps="draft.steps" text label="比较左侧" @update:model-value="changeLeft" />
        <Select v-model="draft.operator"><SelectTrigger class="w-full" aria-label="算式比较方式"><SelectValue>{{ comparisons[draft.operator] }}</SelectValue></SelectTrigger>
          <SelectContent><template v-for="(name, op) in comparisons" :key="op">
            <SelectItem v-if="!textLeft || op === '=' || op === '!='" :value="op">{{ name }}</SelectItem>
          </template></SelectContent>
        </Select>
        <PanoramaOperand v-model="draft.right" :year="year" :steps="draft.steps" :text="textLeft" :numbers="!textLeft" label="比较右侧" />
      </div>
    </div>
    <div v-if="attempted && preview.error" ref="errorEl" tabindex="-1"><FieldError role="alert">{{ preview.error }}</FieldError></div>
    <Teleport defer :to="footerTarget ?? 'body'" :disabled="!footerTarget">
      <div class="flex justify-end gap-2" :class="!footerTarget && 'border-t pt-3'"><Button type="button" variant="outline" @click="emit('cancel')">放弃算式</Button><Button type="button" @click="finish">完成算式</Button></div>
    </Teleport>
  </div>
</template>
