<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import DetailDrawer from '#core/app/components/DetailDrawer.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Button } from '#core/app/components/ui/button'
import { displayRevenue, type IndicatorProvenance, type IndicatorScope } from '../../lib/contracts'
import { metricLabels } from '../../lib/metrics'

const props = defineProps<{ name: string; scope: IndicatorScope; valueId: number }>()
const emit = defineEmits<{ close: []; refresh: [] }>()
const data = ref<IndicatorProvenance>()
const error = ref(false)
const loading = ref(false)
const sources = computed(() => new Map(data.value?.values.map(v => [v.id, v])))
const source = computed(() => sources.value.get(props.valueId))
const history = computed(() => data.value?.history.map(decision => ({ ...decision, value: sources.value.get(decision.valueId) })))
const current = computed(() => data.value?.history.find(h => h.isCurrent))
async function load() {
  loading.value = true
  error.value = false
  try { data.value = await $fetch('/api/economic-indicators/provenance', { query: { ...props.scope } }) }
  catch { error.value = true }
  finally { loading.value = false }
}
onMounted(load)
</script>

<template>
  <DetailDrawer open title="指标出处" :description="name + ' · ' + scope.year + ' 年 · ' + scope.basis" @update:open="emit('close')">
    <p v-if="loading" role="status">正在读取材料…</p>
    <TableFailureState v-if="error" title="材料读取失败" @retry="load" />
    <div v-if="source" class="space-y-5">
      <section class="space-y-1"><h3 class="text-sm text-muted-foreground">本次查询采用的{{ metricLabels[scope.metric] }}</h3>
        <p class="text-xl font-semibold">{{ displayRevenue(source) }}</p><p>{{ source.material }} · {{ source.locator }}</p>
        <p v-if="source.originalValue">材料原值：{{ source.originalValue }}</p>
        <p v-if="source.formula">{{ source.formula }}</p>
        <p v-for="operand in data?.operands?.filter(v => v.id === source?.numeratorId || v.id === source?.denominatorId)" :key="operand.id">{{ metricLabels[operand.metric] }} · {{ displayRevenue(operand) }} · {{ operand.material }} · {{ operand.locator }}</p>
      </section>
      <div v-if="current?.valueId !== valueId" class="space-y-2"><p>该指标的采用来源已变更。</p><Button size="sm" @click="emit('refresh')">刷新查询结果</Button></div>
      <section><h3 class="font-medium">采用历史</h3>
        <ol class="divide-y"><li v-for="h in history" :key="h.id" class="space-y-1 py-2 text-sm">
          <p>{{ h.isCurrent ? '当前采用' : '此前采用' }} · {{ h.value && displayRevenue(h.value) }}</p>
          <p v-if="h.value">{{ h.value.material }} · {{ h.value.locator }}</p><p>{{ h.actor }} · <time :datetime="h.adoptedAt">{{ new Date(h.adoptedAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) }}</time></p><p>{{ h.reason }}</p>
        </li></ol>
      </section>
    </div>
  </DetailDrawer>
</template>
