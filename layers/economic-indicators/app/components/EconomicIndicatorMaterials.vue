<script setup lang="ts">
import { onMounted, ref } from 'vue'
import DetailDrawer from '#core/app/components/DetailDrawer.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { describeFetchError } from '#core/lib/file-content-status'
import { displayRevenue, type IndicatorProvenance, type IndicatorScope } from '../../lib/contracts'

import IndicatorMaterialForm from './IndicatorMaterialForm.vue'
import { metrics, metricLabels, type Metric } from '../../lib/metrics'

const props = defineProps<{ scope: IndicatorScope; name: string }>()
const emit = defineEmits<{ close: []; adopted: [] }>()
const metric = ref(props.scope.metric)
const result = ref<IndicatorProvenance>()
const readFailed = ref(false)
const pending = ref(false)
const saving = ref(false)
const error = ref('')
const adding = ref(false)
const choosing = ref<number>()
const actor = ref('')
const reason = ref('')
const headers = { 'x-economic-indicators-browser': '1' }

async function load() {
  pending.value = true
  readFailed.value = false
  try { result.value = await $fetch<IndicatorProvenance>('/api/economic-indicators/provenance', { query: { ...props.scope, metric: metric.value } }) }
  catch { readFailed.value = true }
  finally { pending.value = false }
}
onMounted(load)

async function chooseMetric(next: Metric) {
  if (metric.value !== next) result.value = undefined
  metric.value = next
  adding.value = false
  choosing.value = undefined
  error.value = ''
  await load()
}
async function save() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
      await $fetch('/api/economic-indicators/adoptions', { method: 'POST', headers, body: {
        valueId: choosing.value, predecessorId: result.value?.history[0]?.id ?? null, actor: actor.value, reason: reason.value,
      } })
      reason.value = ''
      emit('adopted')
    choosing.value = undefined
    adding.value = false
    await load()
  } catch (cause) {
    error.value = describeFetchError(cause)
    if ((cause as { statusCode?: number }).statusCode === 409) {
      choosing.value = undefined
      await load()
    }
  }
  finally { saving.value = false }
}
</script>

<template>
  <DetailDrawer open title="经营与研发指标材料" :description="name + ' · ' + scope.year + ' 年 · ' + scope.basis" floating-size="detail" :prevent-close="saving" @update:open="emit('close')">
    <div class="space-y-5 p-4">
      <Field><FieldLabel for="material-metric">查看指标</FieldLabel><select id="material-metric" v-model="metric" class="h-9 rounded-md border bg-background px-2" :disabled="pending || adding || !!choosing || saving" @change="result = undefined; chooseMetric(metric)">
        <option v-for="key in metrics" :key="key" :value="key">{{ metricLabels[key] }}</option></select></Field>
      <TableFailureState v-if="readFailed" compact title="材料读取失败" @retry="load" />
      <p v-if="pending" role="status">正在读取材料…</p>
      <template v-if="result">
        <div class="flex items-center justify-between"><h3 class="font-medium">材料版本</h3><Button v-if="!adding && !choosing" size="sm" @click="adding = true; error = ''">录入材料</Button></div>
        <p v-if="!result.values.length" class="text-sm text-muted-foreground">此年度和口径尚无材料。</p>
        <article v-for="value in result.values" :key="value.id" class="space-y-1 rounded-md border p-3 text-sm">
          <div class="flex flex-wrap items-center justify-between gap-2"><strong>{{ value.material }}</strong>
            <Badge v-if="result.history[0]?.valueId === value.id">当前采用</Badge>
            <Button v-else-if="!adding && !choosing" size="sm" variant="outline" @click="choosing = value.id; error = ''">采用此材料</Button>
          </div>
          <p v-if="value.formula">{{ value.formula }}</p>
          <template v-if="value.formula">
            <p v-for="[label, id] in [['分子', value.numeratorId], ['分母', value.denominatorId]]" :key="String(label)">
              {{ label }} · <template v-if="id" v-for="operand in result.operands?.filter(v => v.id === id)" :key="operand.id">#{{ operand.id }} {{ operand.material }} · {{ operand.locator }} · {{ displayRevenue(operand) }}</template><template v-else>无已采用值</template>
            </p>
          </template>
          <template v-else><p>{{ value.locator }}</p><p>原值 · {{ value.originalValue ?? '未提供' }} {{ value.unit }}</p></template><p>指标值 · {{ displayRevenue(value) }}</p>
        </article>
        <p v-if="error && !choosing && !adding" role="alert" class="text-destructive">{{ error }}</p>
        <IndicatorMaterialForm v-if="adding" :scope="{ ...scope, metric }" @cancel="adding = false" @busy="saving = $event" @saved="chooseMetric" />
        <form v-if="choosing" class="rounded-md border p-4" @submit.prevent="save">
          <FieldGroup>
            <h3 class="font-medium">{{ '采用材料 · ' + result.values.find(v => v.id === choosing)?.material }}</h3>
            <Field><FieldLabel for="indicator-actor">经办人</FieldLabel><Input id="indicator-actor" v-model="actor" required /></Field>
              <Field><FieldLabel for="indicator-reason">采用依据</FieldLabel><Input id="indicator-reason" v-model="reason" required /></Field>
            <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
            <div class="flex justify-end gap-2"><Button type="button" variant="outline" :disabled="saving" @click="adding = false; choosing = undefined; error = ''">取消</Button>
              <Button type="submit" :disabled="saving">{{ error ? '重试提交' : '确认采用' }}</Button></div>
          </FieldGroup>
        </form>
        <section v-if="result.history.length" class="space-y-2"><h3 class="font-medium">采用历史</h3>
          <article v-for="entry in result.history" :key="entry.id" class="border-l-2 pl-3 text-sm">
            <p class="font-medium">{{ result.values.find(v => v.id === entry.valueId)?.material }} · {{ result.values.find(v => v.id === entry.valueId)?.locator }}</p>
            <p>{{ entry.actor }} · {{ new Date(entry.adoptedAt).toLocaleString('zh-CN') }}</p><p>{{ entry.reason }}</p>
          </article>
        </section>
      </template>
    </div>
  </DetailDrawer>
</template>
