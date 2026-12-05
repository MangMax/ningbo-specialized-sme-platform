<script setup lang="ts">
import { ref, watch } from 'vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import type { IndicatorScope } from '../../lib/contracts'

const emit = defineEmits<{ close: []; select: [scope: IndicatorScope, name: string] }>()
type Enterprise = { id: number; name: string; uscc: string | null }
const keyword = ref('')
const rows = ref<Enterprise[]>([])
const selected = ref<Enterprise>()
const searched = ref(false)
const failed = ref(false)
const busy = ref(false)
const year = ref(new Date().getFullYear() - 1)
const basis = ref('年度实绩')

let revision = 0
watch(keyword, () => {
  revision++
  selected.value = undefined
  searched.value = false
  rows.value = []
  failed.value = false
  busy.value = false
}, { flush: 'sync' })

async function search() {
  const attempt = ++revision
  selected.value = undefined
  busy.value = true
  failed.value = false
  try {
    const result = await $fetch<{ rows: Enterprise[] }>('/api/core/enterprises', { query: { name: keyword.value.trim(), limit: 25 } })
    if (attempt !== revision) return
    rows.value = result.rows
    searched.value = true
  } catch { if (attempt === revision) failed.value = true }
  finally { if (attempt === revision) busy.value = false }
}

function choose() {
  if (selected.value && basis.value.trim()) emit('select', { metric: 'revenue', enterpriseId: selected.value.id, year: Number(year.value), basis: basis.value.trim() }, selected.value.name)
}
</script>

<template>
  <ModalDialog open title="选择指标材料" @update:open="emit('close')">
    <form class="mb-4 flex items-end gap-2" @submit.prevent="search">
      <Field><FieldLabel for="indicator-enterprise">企业名称</FieldLabel>
        <Input id="indicator-enterprise" v-model="keyword" required placeholder="输入企业名称" /></Field>
      <Button variant="outline" :disabled="busy">查询</Button>
    </form>
    <p v-if="busy" role="status">正在查询企业…</p>
    <TableFailureState v-if="failed" :compact="!!rows.length" :description="rows.length ? '已保留上次查询的企业。' : '请重新查询企业。'" title="企业查询失败" @retry="search" />
    <div class="mb-4 grid max-h-48 gap-1 overflow-auto">
      <Button v-for="row in rows" :key="row.id" type="button" :aria-pressed="selected?.id === row.id" :variant="selected?.id === row.id ? 'secondary' : 'ghost'" class="h-auto min-w-0 flex-col items-start gap-0.5 whitespace-normal py-2 text-left" :disabled="busy || failed" @click="selected = row"><span class="break-all">{{ row.name }}</span><span v-if="row.uscc" class="break-all text-xs text-muted-foreground">{{ row.uscc }}</span></Button>
      <p v-if="searched && !rows.length" class="text-sm text-muted-foreground">未找到匹配企业</p>
    </div>
    <form id="indicator-scope" @submit.prevent="choose">
      <FieldGroup>
        <p v-if="selected" class="text-sm font-medium">已选企业 · {{ selected.name }}</p>
        <Field><FieldLabel for="indicator-year">数据年度</FieldLabel><Input id="indicator-year" v-model="year" type="number" min="1000" max="9999" required /></Field>
        <Field><FieldLabel for="indicator-basis">指标口径</FieldLabel><Input id="indicator-basis" v-model="basis" required /></Field>
      </FieldGroup>
    </form>
    <template #footer><Button variant="outline" @click="emit('close')">取消</Button><Button form="indicator-scope" type="submit" :disabled="!selected || busy || failed">查看材料</Button></template>
  </ModalDialog>
</template>
