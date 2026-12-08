<script setup lang="ts">
import TableToolbar from '#core/app/components/TableToolbar.vue'
import { computed, reactive, ref, watch } from 'vue'
import { LOG_LEVELS, LOG_OUTCOMES, LOG_SOURCES, type LogFilter } from '#core/lib/logging/contract'
import { sourceLabel, outcomeLabel, logModuleLabel, getLogModuleOptions } from './logPresentation'
import { Button } from '#core/app/components/ui/button'
import { Separator } from '#core/app/components/ui/separator'
import { Input } from '#core/app/components/ui/input'
import { Field, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '#core/app/components/ui/select'
import DisclosurePanel from '#core/app/components/DisclosurePanel.vue'
import DateTimePicker from '../DateTimePicker.vue'
const props = defineProps<{ filter: LogFilter }>()
const emit = defineEmits<{ apply: [value: Record<string, string>] }>()
const draft = reactive<Record<string, string>>({})
const advancedOpen = ref(false)
const ids = [
  { key: 'requestId', label: '请求标识' },
  { key: 'traceId', label: '链路标识' },
  { key: 'taskId', label: '任务标识' },
  { key: 'fileId', label: '文件编号' },
  { key: 'batchId', label: '批次标识' },
  { key: 'actorId', label: '操作人标识' },
  { key: 'resourceId', label: '资源标识' }
]
const choices = [
  { key: 'level', label: '级别', values: LOG_LEVELS },
  { key: 'source', label: '来源', values: LOG_SOURCES },
  { key: 'module', label: '模块', values: getLogModuleOptions() },
  { key: 'outcome', label: '结果', values: LOG_OUTCOMES }
]
const advancedKeys = ['from', 'to', ...ids.map((i) => i.key)] as const
const liveValues = computed(() => Object.keys(props.filter).filter((key) => key !== 'limit' && key !== 'cursor'))
const appliedAdvanced = computed(
  () => advancedKeys.filter((key) => props.filter[key as keyof LogFilter]).length
)
const advancedTitle = computed(() =>
  appliedAdvanced.value
    ? `更多筛选（已启用 ${appliedAdvanced.value} 项）`
    : '更多筛选（时间与关联标识）'
)
const showReset = computed(() => liveValues.value.length > 0)
const choiceLabel = (key: string, value: string) =>
  key === 'source' ? sourceLabel(value) : key === 'outcome' ? outcomeLabel(value) : key === 'module' ? logModuleLabel(value) : value
/** 收起时也认得出每个下拉管的是哪一类；选中后把类别带在值前面。 */
const summary = (choice: (typeof choices)[number]) =>
  draft[choice.key] && draft[choice.key] !== ':all'
    ? `${choice.label} · ${choiceLabel(choice.key, draft[choice.key]!)}`
    : `全部${choice.label}`
function localTime(iso: string | undefined) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return ''
  const date = new Date(iso)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
}
watch(
  () => props.filter,
  (filter) => {
    for (const key of ['operation', ...ids.map((i) => i.key)])
      draft[key] = String(filter[key as keyof LogFilter] ?? '')
    for (const choice of choices)
      draft[choice.key] = String(filter[choice.key as keyof LogFilter] ?? ':all')
    draft.from = localTime(filter.from)
    draft.to = localTime(filter.to)
    if (filter.from || filter.to || ids.some((i) => !!filter[i.key as keyof LogFilter])) advancedOpen.value = true
  },
  { immediate: true }
)
const filterOpen = ref(false)

function apply() {
  const value: Record<string, string> = {}
  for (const key of ['operation', ...ids.map((i) => i.key), ...choices.map((i) => i.key)])
    if (draft[key] && draft[key] !== ':all') value[key] = draft[key]!.trim()
  for (const key of ['from', 'to']) if (draft[key]) value[key] = new Date(draft[key]!).toISOString()
  emit('apply', value)
  filterOpen.value = false
}
function reset() {
  for (const key of ['operation', ...ids.map((i) => i.key)]) draft[key] = ''
  for (const choice of choices) draft[choice.key] = ':all'
  draft.from = ''
  draft.to = ''
  advancedOpen.value = false
  emit('apply', {})
  filterOpen.value = false
}
</script>
<template>
  <TableToolbar v-model:filter-open="filterOpen">
    <template #filters>
      <form id="log-filter-form"
        class="grid w-full min-w-0 gap-3"
        aria-label="日志筛选"
        @submit.prevent="apply"
      >
        <FieldGroup
          class="flex flex-row flex-wrap gap-2"
        >
          <Field
            v-for="choice in choices"
            :key="choice.key"
            orientation="horizontal"
            class="shrink-0"
            :class="choice.key === 'module' ? 'w-36 sm:w-40' : 'w-28 sm:w-32'"
          >
            <FieldLabel :for="`log-${choice.key}`" class="sr-only">{{ choice.label }}</FieldLabel>
            <Select v-model="draft[choice.key]">
              <SelectTrigger
                :id="`log-${choice.key}`"
                size="sm"
                class="bg-card w-full shadow-none data-[active=true]:border-primary/45 data-[active=true]:bg-accent data-[active=true]:text-accent-foreground"
                :data-active="!!draft[choice.key] && draft[choice.key] !== ':all'"
              >
                <SelectValue>{{ summary(choice) }}</SelectValue>
              </SelectTrigger>
              <SelectContent><SelectGroup>
                  <SelectItem value=":all">全部{{ choice.label }}</SelectItem>
                  <SelectItem v-for="value in choice.values" :key="value" :value="value">{{ choiceLabel(choice.key, value) }}</SelectItem>
                </SelectGroup></SelectContent>
            </Select>
          </Field>
          <Separator orientation="vertical" class="hidden h-5 sm:block" aria-hidden="true" />
          <Field orientation="horizontal" class="min-w-36 flex-1 sm:max-w-56">
            <FieldLabel for="log-operation" class="sr-only">操作（精确匹配）</FieldLabel>
            <Input
              id="log-operation"
              v-model="draft.operation"
              maxlength="96"
              class="bg-card h-8 shadow-none"
              placeholder="操作，精确匹配"
              />
          </Field>
        </FieldGroup>
        <DisclosurePanel
          v-model:open="advancedOpen"
          keep-mounted
          compact
          :heading-level="2"
          :title="advancedTitle"
          trigger-class="px-0 py-2"
          content-class="pt-1 pb-0"
          class="min-w-0 border-t pt-2"
        >
          <FieldGroup class="grid min-w-0 grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
            <Field v-for="key in ['from', 'to']" :key="key">
              <FieldLabel :for="`log-${key}`">{{ key === 'from' ? '开始时间' : '结束时间' }}（本地时间）</FieldLabel>
              <DateTimePicker
                :id="`log-${key}`"
                :model-value="draft[key] ?? ''"
                :label="key === 'from' ? '开始时间' : '结束时间'"
                @update:model-value="draft[key] = $event"
                />
            </Field>
            <Field v-for="id in ids" :key="id.key">
              <FieldLabel :for="`log-${id.key}`">{{ id.label }}（精确匹配）</FieldLabel>
              <Input :id="`log-${id.key}`" v-model="draft[id.key]" maxlength="128" />
            </Field>
          </FieldGroup>
        </DisclosurePanel>
      </form>
    </template>
    <template #filter-footer>
      <Button v-if="showReset" type="button" variant="ghost" @click="reset">重置</Button>
      <Button type="submit" form="log-filter-form">应用筛选</Button>
    </template>
    <template #sort>
      <slot name="sort" />
    </template>
    <template #columns>
      <slot name="columns" />
    </template>
    <template #actions>
      <slot name="actions" />
    </template>
  </TableToolbar>
</template>
