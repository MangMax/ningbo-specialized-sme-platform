<script setup lang="ts">
import { nextTick, onMounted, reactive, ref } from 'vue'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { Checkbox } from '#core/app/components/ui/checkbox'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { describeFetchError } from '#core/lib/file-content-status'
import type { IndicatorScope } from '../../lib/contracts'
import { label, reported } from '../../lib/reported-value'
import { metrics, metricLabels, unitsFor, ratioFormula, type Metric } from '../../lib/metrics'

const props = defineProps<{ scope: IndicatorScope }>()
const emit = defineEmits<{ saved: [metrics: Metric[]]; cancel: []; busy: [value: boolean] }>()
const material = ref('')
const rows = reactive(metrics.map(metric => ({
  metric, selected: metric === props.scope.metric, calculate: false, locator: '', originalValue: '',
  unit: unitsFor(metric).includes('万元') ? '万元' : unitsFor(metric)[0]!, amount: '', lower: '', upper: '',
})))
const validation = ref<{ id: string; message: string }>()
function fieldState(id: string) {
  const invalid = validation.value?.id === id
  return { 'aria-invalid': invalid, 'aria-describedby': invalid ? id + '-error' : undefined }
}
const transient = ref(false)
onMounted(() => document.getElementById('indicator-material')?.focus())
async function invalid(id: string, message: string) {
  validation.value = { id, message }
  await nextTick()
  document.getElementById(id)?.focus()
}
const busy = ref(false)
const error = ref('')
async function save() {
  if (busy.value) return
  validation.value = undefined
  error.value = ''
  transient.value = false
  if (!label.safeParse(material.value).success) return invalid('indicator-material', '请填写材料名称及版本（最多 500 字）。')
  const selected = rows.filter(r => r.selected)
  const values = []
  for (const row of selected) {
    if (row.calculate) {
      values.push({ metric: row.metric, calculate: true })
      continue
    }
    if (!row.locator.trim()) return invalid(row.metric + '-locator', '请填写页码、单元格或行列。')
    if (!row.amount.trim() && row.metric !== 'revenue') return invalid(row.metric + '-amount', '请填写精确值。')
    const parsed = reported.safeParse({ metric: row.metric, locator: row.locator, unit: row.unit,
      amount: row.amount || undefined, originalValue: row.originalValue || undefined,
      lower: row.lower || undefined, upper: row.upper || undefined })
    if (!parsed.success) {
      const issue = parsed.error.issues[0]!
      return invalid(row.metric + '-' + String(issue.path[0]), issue.message)
    }
    values.push(parsed.data)
  }
  busy.value = true
  emit('busy', true)
  try {
    const { enterpriseId, year, basis } = props.scope
    const response = await $fetch<{ values: { metric: Metric }[] }>('/api/economic-indicators/materials', { method: 'POST', headers: { 'x-economic-indicators-browser': '1' },
      body: { enterpriseId, year, basis, material: material.value, values } })
    emit('saved', response.values.map(value => value.metric))
  } catch (cause) {
    transient.value = ((cause as { statusCode?: number }).statusCode ?? 500) >= 500
    error.value = transient.value ? '未能保存材料，已保留填写内容。请重试。' : describeFetchError(cause)
  }
  finally { busy.value = false; emit('busy', false) }
}
</script>

<template>
  <form class="space-y-3 rounded-md border p-3" novalidate @submit.prevent="save">
    <fieldset class="space-y-3" :disabled="busy" @input="validation = undefined">
      <legend class="mb-2 font-medium">录入材料</legend>
      <Field><FieldLabel for="indicator-material">材料名称及版本</FieldLabel><Input id="indicator-material" v-bind="fieldState('indicator-material')" v-model="material" required maxlength="500" /></Field>
      <p v-if="validation?.id === 'indicator-material'" id="indicator-material-error" role="alert" class="text-sm text-destructive">{{ validation.message }}</p>
      <fieldset v-for="row in rows" :key="row.metric" class="space-y-2 rounded-md border p-3">
        <div class="flex items-center gap-2"><Checkbox :id="row.metric + '-selected'" v-model="row.selected" :disabled="busy" />
          <FieldLabel :for="row.metric + '-selected'">{{ metricLabels[row.metric] }}</FieldLabel></div>
        <template v-if="row.selected">
          <div v-if="row.metric === 'rdRatio'" class="flex items-center gap-2"><Checkbox id="ratio-calculate" v-model="row.calculate" :disabled="busy" />
            <FieldLabel for="ratio-calculate">根据已采用值计算</FieldLabel></div>
          <p v-if="row.calculate" class="text-sm text-muted-foreground">{{ ratioFormula }} · 使用本年度及口径已采用的来源值</p>
          <div v-else class="grid gap-3 sm:grid-cols-2">
            <Field><FieldLabel :for="row.metric + '-locator'">页码、单元格或行列</FieldLabel><Input :id="row.metric + '-locator'" v-bind="fieldState(row.metric + '-locator')" v-model="row.locator" required maxlength="500" /></Field>
            <Field><FieldLabel :for="row.metric + '-originalValue'">材料原值</FieldLabel><Input :id="row.metric + '-originalValue'" v-bind="fieldState(row.metric + '-originalValue')" v-model="row.originalValue" maxlength="2000" /></Field>
            <Field><FieldLabel :for="row.metric + '-amount'">精确值</FieldLabel><Input :id="row.metric + '-amount'" v-bind="fieldState(row.metric + '-amount')" v-model="row.amount" :required="row.metric !== 'revenue'" inputmode="decimal" /></Field>
            <Field v-if="unitsFor(row.metric).length > 1"><FieldLabel :for="row.metric + '-unit'">单位</FieldLabel>
              <Select v-model="row.unit" :disabled="busy"><SelectTrigger :id="row.metric + '-unit'" class="w-full" v-bind="fieldState(row.metric + '-unit')"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem v-for="unit in unitsFor(row.metric)" :key="unit" :value="unit">{{ unit }}</SelectItem></SelectContent></Select>
            </Field>
            <div v-else class="space-y-1 text-sm"><span class="text-muted-foreground">单位</span><p>{{ row.unit }}</p></div>
            <template v-if="row.metric === 'revenue'">
              <Field><FieldLabel for="revenue-lower">区间下限</FieldLabel><Input id="revenue-lower" v-bind="fieldState('revenue-lower')" v-model="row.lower" inputmode="decimal" /></Field>
              <Field><FieldLabel for="revenue-upper">区间上限</FieldLabel><Input id="revenue-upper" v-bind="fieldState('revenue-upper')" v-model="row.upper" inputmode="decimal" /></Field>
            </template>
            <p v-if="validation?.id.startsWith(row.metric + '-' )" :id="validation.id + '-error'" role="alert" class="text-sm text-destructive sm:col-span-2">{{ validation.message }}</p>
          </div>
        </template>
      </fieldset>
    </fieldset>
    <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
    <div class="flex justify-end gap-2"><Button type="button" variant="outline" :disabled="busy" @click="emit('cancel')">取消</Button>
      <Button type="submit" :disabled="busy || !rows.some(row => row.selected)">{{ transient ? '重试提交' : '保存材料' }}</Button></div>
  </form>
</template>
