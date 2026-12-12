<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import DetailDrawer from '#core/app/components/DetailDrawer.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { TriangleAlert } from '@lucide/vue'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { describeFetchError } from '#core/lib/file-content-status'
import { displayRevenue, type IndicatorProvenance, type IndicatorScope } from '../../lib/contracts'

import { sourceMetricLabels } from '../../lib/source-metrics'
import IndicatorMaterialForm from './IndicatorMaterialForm.vue'
import { metrics, metricLabels, type Metric } from '../../lib/metrics'

const props = defineProps<{ scope: IndicatorScope; name: string }>()
const emit = defineEmits<{ close: []; adopted: [] }>()
const receipt = ref('')
const metric = ref(props.scope.metric)
const result = ref<IndicatorProvenance>()
const loadedMetric = ref<Metric>()
const editable = computed(() => loadedMetric.value === metric.value && !readFailed.value && !pending.value)
const readFailed = ref(false)
const pending = ref(false)
const saving = ref(false)
const error = ref('')
const adding = ref(false)
const choosing = ref<number>()
const conflict = ref(false)
const latest = computed(() => result.value?.values.find(v => v.id === result.value?.history[0]?.valueId))
async function choose(id: number) {
  choosing.value = id
  conflict.value = false
  error.value = ''
  await nextTick()
  document.getElementById('indicator-actor')?.focus()
}
const actor = ref('')
const reason = ref('')
const headers = { 'x-economic-indicators-browser': '1' }

let revision = 0
async function load() {
  const request = ++revision
  const requestedMetric = metric.value
  pending.value = true
  readFailed.value = false
  try {
    const response = await $fetch<IndicatorProvenance>('/api/economic-indicators/provenance', { query: { ...props.scope, metric: requestedMetric } })
    if (request !== revision) return
    result.value = response
    loadedMetric.value = requestedMetric
  }
  catch { if (request === revision) readFailed.value = true }
  finally { if (request === revision) pending.value = false }
}
onMounted(load)

function saved(savedMetrics: Metric[]) {
  const [first] = savedMetrics
  if (!first) return
  void chooseMetric(first)
  receipt.value = '已保存 ' + savedMetrics.length + ' 项指标：' + savedMetrics.map(key => metricLabels[key]).join('、')
}
async function chooseMetric(next: Metric) {
  receipt.value = ''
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
    error.value = ((cause as { statusCode?: number }).statusCode ?? 500) >= 500 ? '未能提交采用决定。请重试。' : describeFetchError(cause)
    if ((cause as { statusCode?: number }).statusCode === 409) {
      conflict.value = true
      error.value = ''
      await load()
    }
  }
  finally { saving.value = false }
}
</script>

<template>
  <DetailDrawer open title="经营与研发指标材料" :description="name + ' · ' + scope.year + ' 年 · ' + scope.basis" floating-size="detail" :prevent-close="saving" @update:open="emit('close')">
    <div class="space-y-5">
      <Field><FieldLabel for="material-metric">查看指标</FieldLabel><Select :model-value="metric" :disabled="adding || !!choosing || saving" @update:model-value="chooseMetric($event as Metric)">
        <SelectTrigger id="material-metric" class="w-full"><SelectValue /></SelectTrigger>
        <SelectContent><SelectItem v-for="key in metrics" :key="key" :value="key">{{ metricLabels[key] }}</SelectItem></SelectContent>
      </Select></Field>
      <p v-if="receipt" role="status" class="text-sm font-medium">{{ receipt }}</p>
      <TableFailureState v-if="readFailed" :compact="!!result" :pending="pending" title="材料读取失败" :description="result && loadedMetric ? '保留上次读取的' + metricLabels[loadedMetric] + '材料。' : '可以重新读取此指标的材料。'" @retry="load" />
      <p v-if="pending" role="status">正在读取材料…</p>
      <template v-if="result">
        <details v-if="result.observations?.length" open class="space-y-2">
          <summary class="cursor-pointer font-medium">{{ scope.year }} 年旧源观察 · {{ result.observations.length }} 项</summary>
          <p class="text-sm text-muted-foreground">来源为旧系统企业年度指标。日常统计只在旧源观察列展示当前码的值，不影响本地采用决定。</p>
          <article v-for="row in result.observations" :key="row.sourceRowId + ':' + row.locator" class="space-y-1 rounded-md border p-3 text-sm">
            <div class="flex flex-wrap items-center justify-between gap-1">
              <strong>{{ sourceMetricLabels[row.metric] }}</strong>
              <Badge variant="secondary">{{ row.basis }}</Badge>
            </div>
            <p v-if="row.originalValue !== null" class="break-all">{{ row.interval ? '区间原文' : row.amount === null ? '原文' : '精确值' }} · {{ row.originalValue }}（{{ row.unit }}）</p>
            <p v-else>来源已清空，日常统计留空</p>
            <p v-if="row.attribution === 'historical'">已归并旧码 · 仅供历史查阅，未纳入日常统计</p>
            <p v-else-if="row.attribution === 'pending'">归属待核 · 未纳入日常统计</p>
            <p v-else-if="row.originalValue !== null">当前码 · 纳入日常统计</p>
            <p class="break-all text-xs text-muted-foreground">来源信用代码 · {{ row.sourceUscc || '缺失' }}</p>
            <details class="text-xs text-muted-foreground">
              <summary class="cursor-pointer">查看原始出处</summary>
              <p class="mt-1 break-all">{{ row.material }} · ID {{ row.sourceRowId }} · {{ row.locator }}</p>
            </details>
          </article>
        </details>
        <div class="flex items-center justify-between"><h3 class="font-medium">{{ loadedMetric && loadedMetric !== metric ? metricLabels[loadedMetric] + ' · ' : '' }}材料版本</h3><Button v-if="editable && !adding && !choosing" size="sm" @click="adding = true; receipt = ''; error = ''">录入材料</Button></div>
        <p v-if="!result.values.length" class="text-sm text-muted-foreground">此年度和口径尚无材料。</p>
        <article v-for="value in result.values" :key="value.id" class="space-y-1 rounded-md border p-3 text-sm">
          <div class="flex flex-wrap items-center justify-between gap-2"><strong>{{ value.material }}</strong>
            <Badge v-if="result.history[0]?.valueId === value.id">当前采用</Badge>
            <Button v-else-if="editable && !adding && !choosing" size="sm" variant="outline" @click="choose(value.id)">采用此材料</Button>
          </div>
          <p v-if="value.formula">{{ value.formula }}</p>
          <template v-if="value.formula">
            <p v-for="[label, id] in [['分子', value.numeratorId], ['分母', value.denominatorId]]" :key="String(label)">
              {{ label }} · <template v-if="id" v-for="operand in result.operands?.filter(v => v.id === id)" :key="operand.id">{{ operand.material }} · {{ operand.locator }} · {{ displayRevenue(operand) }}</template><template v-else>无已采用值</template>
            </p>
          </template>
          <template v-else><p>{{ value.locator }}</p><p v-if="value.originalValue"><span class="text-muted-foreground">原文 · </span><span class="whitespace-pre-wrap">{{ value.originalValue }}</span></p></template><p>指标值 · {{ displayRevenue(value) }}<span v-if="!value.formula && value.amount === null && value.lower === null && value.upper === null">（{{ value.unit }}）</span></p>
        </article>
        <p v-if="error && !choosing && !adding" role="alert" class="text-destructive">{{ error }}</p>
        <IndicatorMaterialForm v-if="adding" :scope="{ ...scope, metric }" @cancel="adding = false" @busy="saving = $event" @saved="saved" />
        <form v-if="choosing" class="rounded-md border p-4" @submit.prevent="save">
          <FieldGroup>
            <div v-if="conflict" role="alert" class="rounded-md border border-warning-border bg-warning-bg p-3">
              <p class="flex items-center gap-2 font-medium"><TriangleAlert class="size-4 text-warning" aria-hidden="true" />采用记录已更新，请重新核对。</p>
              <p v-if="latest && !readFailed">最新采用 · {{ latest.material }} · {{ latest.locator }} · {{ displayRevenue(latest) }}</p>
            </div>
            <h3 class="font-medium">{{ '采用材料 · ' + result.values.find(v => v.id === choosing)?.material }}</h3>
            <Field><FieldLabel for="indicator-actor">经办人</FieldLabel><Input id="indicator-actor" v-model="actor" :disabled="saving" required maxlength="500" pattern=".*\S.*" /></Field>
              <Field><FieldLabel for="indicator-reason">采用依据</FieldLabel><Input id="indicator-reason" v-model="reason" :disabled="saving" required maxlength="500" pattern=".*\S.*" /></Field>
            <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
            <div class="flex justify-end gap-2"><Button type="button" variant="outline" :disabled="saving" @click="adding = false; choosing = undefined; error = ''">取消</Button>
              <Button type="submit" :disabled="saving || pending || readFailed">{{ conflict ? '重新确认采用' : error ? '重试提交' : '确认采用' }}</Button></div>
          </FieldGroup>
        </form>
        <section v-if="result.history.length" class="space-y-2"><h3 class="font-medium">{{ loadedMetric && loadedMetric !== metric ? metricLabels[loadedMetric] + ' · ' : '' }}采用历史</h3>
          <article v-for="entry in result.history" :key="entry.id" class="border-l-2 pl-3 text-sm">
            <p class="font-medium">{{ result.values.find(v => v.id === entry.valueId)?.material }} · {{ result.values.find(v => v.id === entry.valueId)?.locator }}</p>
            <p>{{ entry.actor }} · {{ new Date(entry.adoptedAt).toLocaleString('zh-CN') }}</p><p>{{ entry.reason }}</p>
          </article>
        </section>
      </template>
    </div>
  </DetailDrawer>
</template>
