<script setup lang="ts">
import TableToolbar from '#core/app/components/TableToolbar.vue'
import { computed, nextTick, ref } from 'vue'
import { ListOrdered, SlidersHorizontal } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import ModalDialog from '../ModalDialog.vue'
import EnterpriseDictionaryCascade from './EnterpriseDictionaryCascade.vue'
import TableSortRules from '../TableSortRules.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { normalizeReviewedUscc } from '#core/lib/enterprise-uscc'
import {
  enterpriseLibraryColumnLabels, enterpriseLibrarySortFields, type EnterpriseLibraryFilters, type EnterpriseLibrarySort,
} from '#core/lib/core/enterprise-library'
import type { DictionaryEntry } from '#core/lib/dictionaries'

const props = defineProps<{
  filters: EnterpriseLibraryFilters
  sorts: readonly EnterpriseLibrarySort[]
  regions?: DictionaryEntry[]
  industries?: DictionaryEntry[]
  regionsError?: unknown
  industriesError?: unknown
}>()
const emit = defineEmits<{
  apply: [filters: EnterpriseLibraryFilters, sorts: EnterpriseLibrarySort[]]
  retryRegions: []
  retryIndustries: []
}>()
const open = ref(false)
const filters = ref<EnterpriseLibraryFilters>({})
const sorts = ref<EnterpriseLibrarySort[]>([])
const tab = ref('filters')
const invalidUscc = ref(false)
const textFields = [
  { key: 'name', label: enterpriseLibraryColumnLabels.name, limit: 500 },
  { key: 'uscc', label: enterpriseLibraryColumnLabels.uscc, limit: 35 },
  { key: 'registeredAddress', label: enterpriseLibraryColumnLabels.registeredAddress, limit: 500 },
  { key: 'operatingAddress', label: enterpriseLibraryColumnLabels.operatingAddress, limit: 500 },
] as const
const region = computed({
  get: () => ({ parent: filters.value.districtCode, child: filters.value.townshipCode }),
  set: value => { filters.value = { ...filters.value, districtCode: value.parent, townshipCode: value.child } },
})
const industry = computed({
  get: () => ({ parent: filters.value.industryDivisionCode, child: filters.value.industryCode }),
  set: value => { filters.value = { ...filters.value, industryDivisionCode: value.parent, industryCode: value.child } },
})

function edit(next: string) {
  filters.value = { ...props.filters }
  sorts.value = props.sorts.map(rule => ({ ...rule }))
  invalidUscc.value = false
  tab.value = next
  open.value = true
}

function reset() {
  if (tab.value === 'sort') sorts.value = []
  else {
    filters.value = {}
    invalidUscc.value = false
  }
}

function apply() {
  const result = { ...filters.value }
  for (const { key } of textFields) result[key] = result[key]?.trim() || undefined
  if (result.uscc) {
    result.uscc = normalizeReviewedUscc(result.uscc)
    if (!/^[A-Z0-9]{18}$/.test(result.uscc)) {
      invalidUscc.value = true
      tab.value = 'filters'
      void nextTick(() => document.getElementById('enterprise-filter-uscc')?.focus())
      return
    }
  }
  emit('apply', result, sorts.value.map(rule => ({ ...rule })))
  open.value = false
}
</script>

<template>
  <div class="min-w-0">
    <TableToolbar>
      <template #filter-trigger>
        <Button id="enterprise-filter-trigger" variant="outline" type="button" size="sm" aria-haspopup="dialog" :aria-expanded="open && tab === 'filters'" @click="edit('filters')"><SlidersHorizontal aria-hidden="true" />筛选</Button>
      </template>
      <template #sort>
        <Button type="button" size="sm" variant="outline" aria-haspopup="dialog" :aria-expanded="open && tab === 'sort'" @click="edit('sort')"><ListOrdered aria-hidden="true" />排序</Button>
      </template>
      <template #columns>
        <slot name="columns" />
      </template>
      <template #actions>
        <slot name="quick-search" />
      </template>
    </TableToolbar>
    <ModalDialog v-model:open="open" :title="tab === 'filters' ? '筛选条件' : '排序优先级'" size="lg">
      <form id="enterprise-list-conditions" @submit.prevent="apply">
        <FieldGroup v-if="tab === 'filters'" class="grid min-w-0 grid-cols-2 gap-x-3 gap-y-2 @min-[42rem]/enterprise-filters:grid-cols-4">
          <Field v-for="item in textFields" :key="item.key" class="min-w-0 gap-1.5">
            <FieldLabel :for="`enterprise-filter-${item.key}`" class="text-muted-foreground text-xs">{{ item.label }}</FieldLabel>
            <Input
              :id="`enterprise-filter-${item.key}`" v-model="filters[item.key]" size="sm" :maxlength="item.limit"
              :aria-invalid="item.key === 'uscc' && invalidUscc ? true : undefined"
              :aria-describedby="item.key === 'uscc' && invalidUscc ? 'enterprise-filter-uscc-error' : undefined"
              @update:model-value="item.key === 'uscc' && (invalidUscc = false)"
            />
            <FieldError v-if="item.key === 'uscc' && invalidUscc" id="enterprise-filter-uscc-error" role="alert">请输入完整的 18 位信用代码。</FieldError>
          </Field>
          <TableFailureState v-if="regionsError" class="col-span-full" title="区划字典暂时无法加载" :error="regionsError" description="已保留当前筛选，可重新加载选项。" compact @retry="emit('retryRegions')" />
          <TableFailureState v-if="industriesError" class="col-span-full" title="行业字典暂时无法加载" :error="industriesError" description="已保留当前筛选，可重新加载选项。" compact @retry="emit('retryIndustries')" />
          <Field class="min-w-0 gap-1.5">
            <FieldLabel for="enterprise-filter-region" class="text-muted-foreground text-xs">区划</FieldLabel>
            <EnterpriseDictionaryCascade
              id="enterprise-filter-region" v-model="region" size="sm" label="区划" kind="region" :entries="regions"
              empty-label="不限" parent-label="按此区县筛选"
            />
          </Field>
          <Field class="min-w-0 gap-1.5">
            <FieldLabel for="enterprise-filter-industry" class="text-muted-foreground text-xs">行业</FieldLabel>
            <EnterpriseDictionaryCascade
              id="enterprise-filter-industry" v-model="industry" size="sm" label="行业" kind="industry" :entries="industries"
              empty-label="不限" parent-label="按此行业大类筛选"
            />
          </Field>
        </FieldGroup>
        <TableSortRules v-else v-model="sorts" :fields="enterpriseLibrarySortFields" :labels="enterpriseLibraryColumnLabels" />
      </form>
      <template #footer>
        <Button variant="ghost" type="button" @click="reset">{{ tab === 'sort' ? '清除排序' : '清除筛选' }}</Button>
        <Button variant="outline" type="button" @click="open = false">取消</Button>
        <Button form="enterprise-list-conditions" type="submit">应用</Button>
      </template>
    </ModalDialog>
  </div>
</template>
