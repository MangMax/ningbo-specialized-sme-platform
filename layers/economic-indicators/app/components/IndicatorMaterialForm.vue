<script setup lang="ts">
import { reactive, ref } from 'vue'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { describeFetchError } from '#core/lib/file-content-status'
import type { IndicatorScope } from '../../lib/contracts'
import { metrics, metricLabels, unitsFor, ratioFormula, type Metric } from '../../lib/metrics'

const props = defineProps<{ scope: IndicatorScope }>()
const emit = defineEmits<{ saved: [metric: Metric]; cancel: []; busy: [value: boolean] }>()
const material = ref('')
const rows = reactive(metrics.map(metric => ({
  metric, selected: metric === props.scope.metric, calculate: false, locator: '', originalValue: '',
  unit: unitsFor(metric).includes('万元') ? '万元' : unitsFor(metric)[0]!, amount: '', lower: '', upper: '',
})))
const busy = ref(false)
const error = ref('')
async function save() {
  if (busy.value) return
  busy.value = true
  emit('busy', true)
  error.value = ''
  const selected = rows.filter(r => r.selected)
  try {
    const { enterpriseId, year, basis } = props.scope
    await $fetch('/api/economic-indicators/materials', { method: 'POST', headers: { 'x-economic-indicators-browser': '1' },
      body: { enterpriseId, year, basis, material: material.value, values: selected.map(r => r.calculate
        ? { metric: r.metric, calculate: true }
        : { metric: r.metric, locator: r.locator, unit: r.unit, amount: r.amount || undefined,
            originalValue: r.originalValue || undefined, lower: r.lower || undefined, upper: r.upper || undefined }) } })
    emit('saved', selected[0]!.metric)
  } catch (cause) { error.value = describeFetchError(cause) }
  finally { busy.value = false; emit('busy', false) }
}
</script>

<template>
  <form class="space-y-3 rounded-md border p-3" @submit.prevent="save">
    <fieldset class="space-y-3" :disabled="busy">
      <legend class="mb-2 font-medium">录入材料</legend>
      <Field><FieldLabel for="indicator-material">材料名称及版本</FieldLabel><Input id="indicator-material" v-model="material" required /></Field>
      <fieldset v-for="row in rows" :key="row.metric" class="space-y-2 rounded-md border p-3">
        <label class="flex items-center gap-2 font-medium"><input v-model="row.selected" type="checkbox" />{{ metricLabels[row.metric] }}</label>
        <template v-if="row.selected">
          <label v-if="row.metric === 'rdRatio'" class="flex items-center gap-2"><input v-model="row.calculate" type="checkbox" />根据已采用值计算</label>
          <p v-if="row.calculate" class="text-sm text-muted-foreground">{{ ratioFormula }} · 使用本年度及口径已采用的来源值</p>
          <div v-else class="grid gap-3 sm:grid-cols-2">
            <Field><FieldLabel :for="row.metric + '-locator'">页码、单元格或行列</FieldLabel><Input :id="row.metric + '-locator'" v-model="row.locator" required /></Field>
            <Field><FieldLabel :for="row.metric + '-original'">材料原值</FieldLabel><Input :id="row.metric + '-original'" v-model="row.originalValue" /></Field>
            <Field><FieldLabel :for="row.metric + '-amount'">精确值</FieldLabel><Input :id="row.metric + '-amount'" v-model="row.amount" :required="row.metric !== 'revenue'" inputmode="decimal" /></Field>
            <Field><FieldLabel :for="row.metric + '-unit'">单位</FieldLabel><select :id="row.metric + '-unit'" v-model="row.unit" class="h-9 rounded-md border bg-background px-2"><option v-for="unit in unitsFor(row.metric)" :key="unit">{{ unit }}</option></select></Field>
            <template v-if="row.metric === 'revenue'">
              <Field><FieldLabel for="revenue-lower">区间下限</FieldLabel><Input id="revenue-lower" v-model="row.lower" inputmode="decimal" /></Field>
              <Field><FieldLabel for="revenue-upper">区间上限</FieldLabel><Input id="revenue-upper" v-model="row.upper" inputmode="decimal" /></Field>
            </template>
          </div>
        </template>
      </fieldset>
    </fieldset>
    <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
    <div class="flex justify-end gap-2"><Button type="button" variant="outline" :disabled="busy" @click="emit('cancel')">取消</Button>
      <Button type="submit" :disabled="busy || !rows.some(row => row.selected)">{{ error ? '重试提交' : '保存材料' }}</Button></div>
  </form>
</template>
