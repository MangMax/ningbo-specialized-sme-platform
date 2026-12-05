<script setup lang="ts">
import { computed } from 'vue'
import { Input } from '#core/app/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { labels, annualSortEntries, annualSortKey, panoramaYears } from '../../lib/panorama'
import { filterUnit, operatorLabels, operators, type PanoramaRule } from '../../lib/panorama-filter'
import { metrics, type Metric } from '../../lib/metrics'

const props = defineProps<{ rule: PanoramaRule; year: number; id: string }>()
const emit = defineEmits<{ change: [rule: PanoramaRule] }>()

const identityFields = ['name', 'uscc', 'district'] as const
const annual = computed(() => annualSortEntries.find(entry => entry.key === props.rule.field))
const noValue = computed(() => ['empty', 'present'].includes(props.rule.op))
const valuePlaceholder = computed(() => {
  if (annual.value) return props.rule.op === 'between' ? '下限' : '输入数值'
  if (props.rule.field === 'name') return '输入企业名称'
  if (props.rule.field === 'uscc') return '输入信用代码'
  if (props.rule.field === 'district') return '输入区县名称'
  return '输入内容'
})

function fieldChange(field: string) {
  const selected = metrics.includes(field as Metric) ? annualSortKey(field as Metric, annual.value?.offset ?? -1) : field
  emit('change', { field: selected, op: operators(selected)[0]!, value: '' })
}
</script>

<template>
  <div class="@container grid min-w-0 gap-2">
    <div class="grid min-w-0 gap-2 @min-[26rem]:grid-cols-[auto_minmax(0,1fr)]">
      <div class="flex min-w-0 items-center gap-2">
        <Select :model-value="annual?.metric ?? rule.field" @update:model-value="v => v && fieldChange(String(v))">
          <SelectTrigger :id="id" aria-label="条件字段" class="min-w-0 flex-1 bg-background font-medium @min-[26rem]:w-40 @min-[26rem]:flex-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>企业信息</SelectLabel>
              <SelectItem v-for="field in identityFields" :key="field" :value="field">{{ labels[field] }}</SelectItem>
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>年度指标</SelectLabel>
              <SelectItem v-for="field in metrics" :key="field" :value="field">{{ labels[field] }}</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
        <Select
          v-if="annual"
          :model-value="String(year + annual.offset)"
          @update:model-value="v => v && annual && emit('change', { ...rule, field: annualSortKey(annual.metric, Number(v) - year) })"
        >
          <SelectTrigger aria-label="指标年份" class="shrink-0 bg-background tabular-nums">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="y in panoramaYears(year)" :key="y" :value="String(y)" class="tabular-nums">{{ y }} 年</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        <Select
          :model-value="rule.op"
          @update:model-value="v => v && emit('change', { ...rule, op: v as PanoramaRule['op'], end: v === 'between' ? rule.end : undefined })"
        >
          <SelectTrigger aria-label="比较方式" class="shrink-0 bg-background @min-[26rem]:w-24">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="op in operators(rule.field)" :key="op" :value="op">{{ operatorLabels[op] }}</SelectItem>
          </SelectContent>
        </Select>

        <template v-if="!noValue">
          <div
            v-if="rule.op === 'between'"
            class="flex min-w-0 flex-1 items-center gap-1.5"
          >
            <Input
              :model-value="rule.value"
              class="min-w-10 flex-1 bg-background tabular-nums"
              aria-label="下限"
              placeholder="下限"
              inputmode="decimal"
              maxlength="200"
              @update:model-value="v => emit('change', { ...rule, value: String(v) })"
            />
            <span class="shrink-0 text-xs text-muted-foreground">至</span>
            <Input
              :model-value="rule.end"
              class="min-w-10 flex-1 bg-background tabular-nums"
              aria-label="上限"
              placeholder="上限"
              inputmode="decimal"
              maxlength="200"
              @update:model-value="v => emit('change', { ...rule, end: String(v) })"
            />
            <span v-if="annual" class="shrink-0 text-xs text-muted-foreground">{{ filterUnit(rule.field) }}</span>
          </div>

          <template v-else>
            <Input
              :model-value="rule.value"
              :class="annual ? 'min-w-20 flex-1 bg-background tabular-nums' : 'min-w-28 flex-1 bg-background'"
              aria-label="比较值"
              :placeholder="valuePlaceholder"
              :inputmode="annual ? 'decimal' : 'text'"
              maxlength="200"
              @update:model-value="v => emit('change', { ...rule, value: String(v) })"
            />
            <span v-if="annual" class="shrink-0 text-xs text-muted-foreground">{{ filterUnit(rule.field) }}</span>
          </template>
        </template>
      </div>
    </div>
  </div>
</template>
