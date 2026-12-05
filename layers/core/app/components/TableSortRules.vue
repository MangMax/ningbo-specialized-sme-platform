<script setup lang="ts" generic="Field extends string">
import { computed, nextTick, shallowRef, useId } from 'vue'
import { ReorderGroup } from 'motion-v'
import TableSortRuleRow from './TableSortRuleRow.vue'
import { ArrowDown, ArrowUp, Plus, X } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
const props = defineProps<{ fields: readonly Field[], labels: Record<Field, string> }>()
const rules = defineModel<{ field: Field, direction: 'asc' | 'desc' }[]>({ required: true })
const prefix = useId()
const unused = computed(() => props.fields.filter(field => rules.value.every(item => item.field !== field)))
const addId = prefix + '-add'
const fieldId = (field: Field) => `${prefix}-sort-${field}`

const dragOrder = shallowRef<Field[]>()
const fieldsInOrder = computed(() => rules.value.map(rule => rule.field))
const orderedRules = computed(() => dragOrder.value
  ? dragOrder.value.flatMap(field => rules.value.filter(rule => rule.field === field))
  : rules.value)

function reorder(order: Field[]) {
  if (dragOrder.value) dragOrder.value = order
  else commitOrder(order)
}
function commitOrder(order: Field[]) {
  const current = fieldsInOrder.value
  if (current.length !== order.length || order.some(field => !current.includes(field))) return
  if (order.some((field, index) => current[index] !== field)) {
    rules.value = order.map(field => rules.value[current.indexOf(field)]!)
  }
}
function finishDrag() {
  if (dragOrder.value) commitOrder(dragOrder.value)
  dragOrder.value = undefined
}

function focus(id: string) {
  void nextTick(() => document.getElementById(id)?.focus())
}

function add() {
  const field = unused.value[0]
  if (!field) return
  rules.value = [...rules.value, { field, direction: 'asc' }]
  focus(fieldId(field))
}

function setField(index: number, value: unknown) {
  if (typeof value !== 'string' || !unused.value.includes(value as Field)) return
  const field = value as Field
  rules.value = rules.value.map((item, i) => i === index ? { ...item, field } : item)
  focus(fieldId(field))
}

function setDirection(index: number, value: unknown) {
  if (value !== 'asc' && value !== 'desc') return
  rules.value = rules.value.map((item, i) => i === index ? { ...item, direction: value } : item)
}

function move(index: number, step: -1 | 1) {
  const target = index + step
  const item = rules.value[index]
  const other = rules.value[target]
  if (!item || !other) return
  const next = [...rules.value]
  next[target] = item
  next[index] = other
  rules.value = next
  focus(fieldId(item.field))
}

function remove(index: number) {
  rules.value = rules.value.filter((_, i) => i !== index)
  const next = rules.value[Math.min(index, rules.value.length - 1)]
  focus(next ? fieldId(next.field) : addId)
}
</script>

<template>
  <div class="@container/sort-rules flex max-w-3xl flex-col gap-3">
    <ReorderGroup v-if="rules.length" as="ol" axis="y" :values="dragOrder ?? fieldsInOrder" aria-label="排序优先级"
      class="flex flex-col gap-3" @update:values="reorder">
      <TableSortRuleRow v-for="(rule, index) in orderedRules" :key="rule.field" :field="rule.field"
        :label="labels[rule.field]" :disabled="rules.length < 2" @drag-start="dragOrder = fieldsInOrder" @drag-end="finishDrag">
        <template #actions>
          <span class="text-sm font-medium">第 {{ index + 1 }} 级</span>
          <div class="ml-auto flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon-sm" :disabled="index === 0"
              :aria-label="`上移第 ${index + 1} 级排序`" @click="move(index, -1)"><ArrowUp aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon-sm" :disabled="index === rules.length - 1"
              :aria-label="`下移第 ${index + 1} 级排序`" @click="move(index, 1)"><ArrowDown aria-hidden="true" /></Button>
            <Button type="button" variant="ghost" size="icon-sm"
              :aria-label="`移除第 ${index + 1} 级排序`" @click="remove(index)"><X aria-hidden="true" /></Button>
          </div>
        </template>
        <div class="grid grid-cols-[minmax(0,1fr)_6rem] gap-2">
          <Select :model-value="rule.field" @update:model-value="setField(index, $event)">
            <SelectTrigger :id="fieldId(rule.field)" class="w-full min-w-0" :aria-label="`第 ${index + 1} 级排序字段`">
              <SelectValue>{{ labels[rule.field] }}</SelectValue>
            </SelectTrigger>
            <SelectContent class="max-w-(--reka-select-content-available-width)">
              <SelectItem v-for="field in fields" :key="field" :value="field"
                :disabled="field !== rule.field && !unused.includes(field)">{{ labels[field] }}</SelectItem>
            </SelectContent>
          </Select>
          <Select :model-value="rule.direction" @update:model-value="setDirection(index, $event)">
            <SelectTrigger class="w-full min-w-0" :aria-label="`第 ${index + 1} 级排序方向`">
              <SelectValue>{{ rule.direction === 'asc' ? '升序' : '降序' }}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="asc">升序</SelectItem>
              <SelectItem value="desc">降序</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </TableSortRuleRow>
    </ReorderGroup>
    <Button :id="addId" type="button" variant="outline" class="self-start" :disabled="!unused.length" @click="add">
      <Plus aria-hidden="true" />添加排序字段
    </Button>
  </div>
</template>
