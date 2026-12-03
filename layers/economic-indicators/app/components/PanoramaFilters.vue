<script setup lang="ts">
import { ref } from 'vue'
import { SlidersHorizontal } from '@lucide/vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import TableSortRules from '#core/app/components/TableSortRules.vue'
import { Field, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { Button } from '#core/app/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { labels, sortFields, titleLabels, type PanoramaConditions } from '../../lib/panorama'

const props = defineProps<{ conditions: PanoramaConditions }>()
const emit = defineEmits<{ apply: [conditions: PanoramaConditions] }>()
const open = ref(false)
const draft = ref<PanoramaConditions>({ ...props.conditions })
function edit() {
  draft.value = { ...props.conditions, sorts: props.conditions.sorts.map(rule => ({ ...rule })) }
  open.value = true
}
function apply() {
  const { year, basis, district, revenueMin, title, sorts } = draft.value
  emit('apply', { year: Number(year), basis: basis.trim(), district: district?.trim() || undefined,
    revenueMin: revenueMin == null || String(revenueMin).trim() === '' ? undefined : String(revenueMin).trim(), title, sorts })
  open.value = false
}
</script>

<template>
  <Button size="sm" variant="outline" @click="edit"><SlidersHorizontal class="size-4" aria-hidden="true" />筛选与排序</Button>
  <ModalDialog v-model:open="open" title="筛选与排序" size="lg">
    <form id="panorama-conditions" class="space-y-5" @submit.prevent="apply">
      <FieldGroup class="grid gap-4 sm:grid-cols-2">
        <Field><FieldLabel for="panorama-district">区县</FieldLabel>
          <Input id="panorama-district" v-model="draft.district" placeholder="例如：鄞州区" maxlength="100" />
        </Field>
        <Field><FieldLabel for="panorama-title">当前有效资格</FieldLabel>
          <Select :model-value="draft.title ?? 'all'" @update:model-value="draft.title = $event === 'all' ? undefined : $event as PanoramaConditions['title']">
            <SelectTrigger id="panorama-title" class="w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">全部资格</SelectItem><SelectItem v-for="(name, key) in titleLabels" :key="key" :value="key">{{ name }}</SelectItem></SelectContent>
          </Select>
        </Field>
        <Field><FieldLabel for="panorama-year">指标年度</FieldLabel>
          <Input id="panorama-year" v-model="draft.year" type="number" min="1000" max="9999" required />
        </Field>
        <Field><FieldLabel for="panorama-basis">指标口径</FieldLabel>
          <Input id="panorama-basis" v-model="draft.basis" required pattern=".*\S.*" maxlength="500" />
        </Field>
        <Field><FieldLabel for="panorama-revenueMin">营业收入下限（万元，含）</FieldLabel>
          <Input id="panorama-revenueMin" v-model="draft.revenueMin" inputmode="decimal" pattern="-?[0-9]+(\.[0-9]+)?" maxlength="100" placeholder="不限" />
        </Field>
      </FieldGroup>
      <section class="space-y-2"><h3 class="text-sm font-medium">排序优先级</h3><TableSortRules v-model="draft.sorts" :fields="sortFields" :labels="labels" /></section>
    </form>
    <template #footer><Button variant="outline" @click="open = false">取消</Button><Button type="submit" form="panorama-conditions">应用</Button></template>
  </ModalDialog>
</template>
