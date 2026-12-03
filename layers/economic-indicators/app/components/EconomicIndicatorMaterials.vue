<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import DetailDrawer from '#core/app/components/DetailDrawer.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { describeFetchError } from '#core/lib/file-content-status'
import { displayRevenue, type IndicatorProvenance, type IndicatorScope } from '../../lib/contracts'

const props = defineProps<{ scope: IndicatorScope; name: string }>()
const emit = defineEmits<{ close: []; adopted: [] }>()
const result = ref<IndicatorProvenance>()
const readFailed = ref(false)
const pending = ref(false)
const saving = ref(false)
const error = ref('')
const adding = ref(false)
const choosing = ref<number>()
const actor = ref('')
const reason = ref('')
const source = reactive({ material: '', locator: '', originalValue: '', unit: '万元', amount: '', lower: '', upper: '' })
const fields = [
  ['material', '材料名称及版本', true], ['locator', '页码、单元格或行列', true],
  ['originalValue', '材料原值', false], ['unit', '单位', true], ['amount', '精确金额', false],
  ['lower', '区间下限', false], ['upper', '区间上限', false],
] as const
const headers = { 'x-economic-indicators-browser': '1' }

async function load() {
  pending.value = true
  readFailed.value = false
  try { result.value = await $fetch<IndicatorProvenance>('/api/economic-indicators/provenance', { query: { ...props.scope } }) }
  catch { readFailed.value = true }
  finally { pending.value = false }
}
onMounted(load)

async function save() {
  if (saving.value) return
  saving.value = true
  error.value = ''
  try {
    if (adding.value) {
      await $fetch('/api/economic-indicators/values', { method: 'POST', headers, body: {
        ...props.scope, ...source, amount: source.amount || null, lower: source.lower || null, upper: source.upper || null, originalValue: source.originalValue || null,
      } })
      Object.assign(source, { material: '', locator: '', originalValue: '', amount: '', lower: '', upper: '' })
    } else {
      await $fetch('/api/economic-indicators/adoptions', { method: 'POST', headers, body: {
        valueId: choosing.value, predecessorId: result.value?.history[0]?.id ?? null, actor: actor.value, reason: reason.value,
      } })
      reason.value = ''
      emit('adopted')
    }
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
  <DetailDrawer open title="年度营收材料" :description="name + ' · ' + scope.year + ' 年 · ' + scope.basis" floating-size="detail" :prevent-close="saving" @update:open="emit('close')">
    <div class="space-y-5 p-4">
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
          <p>{{ value.locator }}</p><p>原值 · {{ value.originalValue ?? '未提供' }} {{ value.unit }}</p><p>金额 · {{ displayRevenue(value) }}</p>
        </article>
        <p v-if="error && !choosing && !adding" role="alert" class="text-destructive">{{ error }}</p>
        <form v-if="adding || choosing" class="rounded-md border p-4" @submit.prevent="save">
          <FieldGroup>
            <h3 class="font-medium">{{ adding ? '录入材料' : '采用材料 · ' + result.values.find(v => v.id === choosing)?.material }}</h3>
            <template v-if="adding">
              <Field v-for="[key, label, required] in fields" :key="key"><FieldLabel :for="'indicator-' + key">{{ label }}</FieldLabel>
                <Input :id="'indicator-' + key" v-model="source[key]" :required="required" :disabled="saving" /></Field>
            </template>
            <template v-else>
              <Field><FieldLabel for="indicator-actor">经办人</FieldLabel><Input id="indicator-actor" v-model="actor" required /></Field>
              <Field><FieldLabel for="indicator-reason">采用依据</FieldLabel><Input id="indicator-reason" v-model="reason" required /></Field>
            </template>
            <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
            <div class="flex justify-end gap-2"><Button type="button" variant="outline" :disabled="saving" @click="adding = false; choosing = undefined; error = ''">取消</Button>
              <Button type="submit" :disabled="saving">{{ error ? '重试提交' : adding ? '保存材料' : '确认采用' }}</Button></div>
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
