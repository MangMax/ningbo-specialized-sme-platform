<script setup lang="ts">
import TableToolbar from '#core/app/components/TableToolbar.vue'
import TableSortHeading from '#core/app/components/TableSortHeading.vue'
import TableActiveSorts from '#core/app/components/TableActiveSorts.vue'
import { primaryAriaSort, toggleTableSort } from '#core/lib/table-sort'
import { computed, ref, shallowRef, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useQuery, useQueryCache } from '@pinia/colada'
import { ChevronLeft, Plus } from '@lucide/vue'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import TableSortSettings from '#core/app/components/TableSortSettings.vue'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import type { TableSort } from '#core/lib/table-sort'
import DictionaryDirectory from '../app/components/DictionaryDirectory.vue'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import { Button } from '#core/app/components/ui/button'
import { CardTitle } from '#core/app/components/ui/card'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import { Field, FieldError, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { Table, TableBody, TableCaption, TableCell, TableEmpty, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import { describeFetchError } from '#core/lib/file-content-status'
import { editableDictionaryKinds, type DictionaryEntry, type EditableDictionaryKind } from '#core/lib/dictionaries'
import type { LeadCatalog } from '../layers/lead-lists/lib/contracts'

const groups = [
  { label: '名单选项', items: [
    { id: 'list-sources', label: '名单来源' },
    { id: 'list-types', label: '名单类型' },
  ] },
  { label: '标准字典', items: [
    { id: 'regions', label: '行政区划' },
    { id: 'industries', label: '行业分类' },
    { id: 'titles', label: '认定称号' },
  ] },
  { label: '业务系列', items: [{ id: 'series', label: '名单系列' }] },
] as const
const kinds = groups.flatMap(group => [...group.items])
const route = useRoute()
const selected = computed(() => kinds.find(kind => kind.id === route.query.kind))
const current = computed(() => selected.value ?? kinds[0]!)
const active = computed(() => current.value.id)
const isNarrow = useMediaQuery('(max-width: 1023px)')
const isCompactPagination = useMediaQuery('(max-width: 1279px)')
const workspace = ref<HTMLElement>()
const optionScroll = ref<HTMLElement>()

watch(selected, (kind, previous) => {
  if (!isNarrow.value || !workspace.value) return
  const target = kind
    ? workspace.value.querySelector<HTMLElement>('#dictionary-detail-title')
    : workspace.value.querySelector<HTMLElement>(`[data-dictionary-link="${previous?.id}"]`)
      ?? workspace.value.querySelector<HTMLElement>('#dictionary-directory-search')
  target?.focus()
}, { flush: 'post' })

const label = computed(() => current.value.label)
const directorySearch = ref('')
const editable = computed(() => editableDictionaryKinds.some(kind => kind === active.value))
const hierarchical = computed(() => active.value === 'regions' || active.value === 'industries')
const hasCode = computed(() => active.value !== 'series')
const columnLabels = computed<Record<string, string>>(() => {
  const labels: Record<string, string> = { name: '名称' }
  if (hasCode.value) labels.code = '编码'
  if (hierarchical.value) labels.detail = '上级'
  if (active.value === 'series') labels.detail = '最近获取'
  return labels
})
const { visible: columns, user, order, hidden, configure, selectUser, reset } = useTableColumns(
  () => 'dictionary-' + active.value, () => Object.keys(columnLabels.value), ['name'],
)
const sorts = ref<TableSort[]>([])
const collator = new Intl.Collator('zh-CN', { numeric: true })
const search = ref('')
const page = ref(1)
const pageSize = ref(25)
watch([active, search, pageSize, sorts], () => { page.value = 1 })
watch([active, search, page], () => {
  if (optionScroll.value) optionScroll.value.scrollTop = 0
}, { flush: 'post' })

const queryCache = useQueryCache()
const list = useQuery({
  key: () => ['dictionary', active.value] as const,
  staleTime: 0,
  query: async ({ entry }): Promise<DictionaryEntry[]> => {
    const kind = entry.key[1]
    if (kind === 'titles') return $fetch<DictionaryEntry[]>('/api/roster/dictionaries/titles')
    if (kind !== 'series') return $fetch<DictionaryEntry[]>(`/api/core/dictionaries/${kind}`)
    const { versions } = await $fetch<LeadCatalog>('/api/lead-lists/versions')
    const series = new Map<string, DictionaryEntry>()
    for (const version of versions) {
      if (!series.has(version.series)) {
        series.set(version.series, { code: String(version.id), name: version.series, detail: version.acquiredOn })
      }
    }
    return [...series.values()]
  },
})
const filtered = computed(() => {
  const term = search.value.trim().normalize('NFKC').toLowerCase()
  return (list.data.value ?? []).filter(entry =>
    !term || [entry.name, hasCode.value ? entry.code : '', entry.detail ?? ''].some(text => text.normalize('NFKC').toLowerCase().includes(term)),
  )
})
const ordered = computed(() => {
  if (!sorts.value.length) return filtered.value
  return filtered.value.toSorted((a, b) => {
    for (const rule of sorts.value) {
      const field = rule.field as 'name' | 'code' | 'detail'
      const left = a[field], right = b[field]
      if (!left && !right) continue
      if (!left) return 1
      if (!right) return -1
      const cmp = collator.compare(left, right)
      if (cmp) return rule.direction === 'asc' ? cmp : -cmp
    }
    return a.code < b.code ? -1 : a.code > b.code ? 1 : 0
  })
})
const visible = computed(() => ordered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

const currentPage = computed(() => list.data.value && ({
  kind: active.value, sorts: sorts.value, label: label.value, columns: columns.value, labels: columnLabels.value,
  rows: visible.value, editable: editable.value, page: page.value, pageSize: pageSize.value, total: filtered.value.length,
}))
const previousPage = shallowRef<typeof currentPage.value>()
watch(currentPage, result => { if (result) previousPage.value = result }, { immediate: true })
const displayed = computed(() => currentPage.value ?? previousPage.value)
const retainedOtherKind = computed(() => !!displayed.value && displayed.value.kind !== active.value)

const editing = ref<{ kind: EditableDictionaryKind; label: string; entry?: DictionaryEntry }>()
const name = ref('')
const saving = ref(false)
const error = ref('')
const saved = ref('')
watch(active, () => {
  sorts.value = []
  search.value = ''
  saved.value = ''
})
function edit(entry?: DictionaryEntry) {
  const kind = editableDictionaryKinds.find(kind => kind === active.value)
  if (!kind) return
  name.value = entry?.name ?? ''
  error.value = ''
  saved.value = ''
  editing.value = { kind, label: label.value, entry }
}

async function save() {
  const draft = editing.value
  if (!draft || saving.value) return
  const trimmed = name.value.trim()
  if (!trimmed) {
    error.value = '请输入名称。'
    return
  }
  error.value = ''
  saving.value = true
  try {
    const result = await $fetch<DictionaryEntry>(`/api/core/dictionaries/${draft.kind}`, {
      method: 'POST',
      headers: { 'x-dictionary-browser': '1' },
      body: draft.entry ? { code: draft.entry.code, previousName: draft.entry.name, name: trimmed } : { name: trimmed },
    })
    const cached = queryCache.getQueryData<DictionaryEntry[]>(['dictionary', draft.kind]) ?? []
    queryCache.setQueryData(['dictionary', draft.kind], [...cached.filter(entry => entry.code !== result.code), result])
    editing.value = undefined
    search.value = result.name
    saved.value = '已保存。'
    await Promise.allSettled([
      list.refetch(),
      queryCache.invalidateQueries({ key: ['lead-lists', 'versions'] }),
    ])
  } catch (cause) {
    error.value = describeFetchError(cause, '保存失败，请重试。')
  } finally {
    saving.value = false
  }
}
useHead({ title: '字典管理' })
</script>

<template>
  <WorkspacePage title="字典管理">
    <div ref="workspace" class="workspace-list-body grid flex-1 min-w-0 grid-rows-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(13rem,16rem)_minmax(0,1fr)]">
      <DictionaryDirectory v-model="directorySearch" :groups="groups" :active="isNarrow ? selected?.id : active"
        :class="{ 'hidden lg:block': selected }" />

      <DataTableCard filter-scroll class="min-w-0" :class="{ 'hidden lg:flex': !selected }" toolbar-class="gap-3">
        <template #toolbar>
          <Button as-child variant="ghost" size="sm" class="-ml-2 w-fit lg:hidden">
            <NuxtLink to="/dictionaries"><ChevronLeft aria-hidden="true" />返回字典目录</NuxtLink>
          </Button>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <CardTitle id="dictionary-detail-title" as="h2" tabindex="-1" class="text-lg">{{ label }}</CardTitle>

          </div>
          <TableToolbar>
            <template #filters>
              <Input v-model="search" type="search" size="sm" :aria-label="`搜索${label}条目`"
                :placeholder="hasCode ? '搜索条目名称或编码' : '搜索条目名称'" class="min-w-32 flex-1 sm:max-w-xs" />
            </template>
            <template #sort>
              <TableSortSettings v-model="sorts" :labels="columnLabels" />
            </template>
            <template #columns>
              <TableColumnSettings :user="user" :order="order" :hidden="hidden" :labels="columnLabels" :required-fields="['name']"
                @configure="configure" @select-user="selectUser" @reset="reset" />
            </template>
            <template #actions>
              <Button variant="outline" size="sm" :disabled="list.isLoading.value" @click="list.refetch()">刷新</Button>
              <Button v-if="editable" size="sm" :disabled="saving || !list.data.value" @click="edit()"><Plus aria-hidden="true" />新增选项</Button>
              <Button v-else-if="active === 'series'" as-child variant="outline" size="sm"><NuxtLink to="/lead-lists">线索名单</NuxtLink></Button>
            </template>
          </TableToolbar>
          <span v-if="saved" role="status" class="text-sm">{{ saved }}</span>
          <TableActiveSorts v-model="sorts" :labels="columnLabels" />
        </template>

        <template #status>
          <TableLoadingStatus kind="ledger" :loading="list.isLoading.value" :label="`正在读取${label}…`" />
        </template>

        <TableFailureState v-if="list.error.value" :title="`${label}加载失败`" :compact="Boolean(displayed)" :description="displayed ? `保留${displayed.label}上次成功的第 ${displayed.page} 页，共 ${displayed.total} 项。` : undefined"
          :pending="list.isLoading.value" @retry="list.refetch()" />
        <p v-if="retainedOtherKind && !list.error.value" role="status" class="px-4 py-2 text-sm">正在读取{{ label }}，暂时显示{{ displayed?.label }}。</p>
        <div v-if="displayed" ref="optionScroll" role="region" aria-label="字典条目" tabindex="0" class="data-table-scroll">
          <Table class="data-table table-fixed">
            <TableCaption class="sr-only">{{ displayed.label }}</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead v-for="field in displayed.columns" :key="field" scope="col"
                  :class="field === 'name' ? undefined : displayed.kind === 'series' || displayed.kind === 'titles' ? 'w-32 sm:w-1/4' : 'w-1/4'" :aria-sort="primaryAriaSort(displayed.sorts, field)">
                  <TableSortHeading :field="field" :label="displayed.labels[field]!" :rules="displayed.sorts" :disabled="retainedOtherKind"
                    @sort="sorts = toggleTableSort(sorts, field)" />
                </TableHead>
                <TableHead v-if="displayed.editable" scope="col" class="w-24 text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow v-for="entry in displayed.rows" :key="entry.code">
                <template v-for="field in displayed.columns" :key="field">
                  <TableCell v-if="field === 'name'" class="whitespace-normal wrap-anywhere">
                    <Button v-if="displayed.kind === 'series'" as-child variant="link" class="h-auto max-w-full justify-start p-0 text-left whitespace-normal">
                      <NuxtLink :to="{ path: '/lead-lists', query: { version: entry.code } }">{{ entry.name }}</NuxtLink>
                    </Button>
                    <template v-else>{{ entry.name }}</template>
                  </TableCell>
                  <TableCell v-else-if="field === 'code'" class="font-mono whitespace-normal wrap-anywhere">{{ entry.code }}</TableCell>
                  <TableCell v-else class="whitespace-normal wrap-anywhere">{{ entry.detail ?? '—' }}</TableCell>
                </template>
                <TableCell v-if="displayed.editable" class="text-right">
                  <Button v-if="entry.code !== 'direct'" variant="ghost" size="sm" :aria-label="`编辑${entry.name}`"
                    :disabled="saving || retainedOtherKind" @click="edit(entry)">编辑</Button>
                  <span v-else class="text-muted-foreground">系统项</span>
                </TableCell>
              </TableRow>
              <TableEmpty v-if="!displayed.rows.length" :colspan="displayed.columns.length + Number(displayed.editable)">
                {{ search.trim() ? '没有匹配的选项' : '暂无字典项' }}
              </TableEmpty>
            </TableBody>
          </Table>
        </div>

        <template #footer>
          <TablePagination v-if="displayed && (displayed.total > 25 || displayed.pageSize !== 25)" :page="displayed.page" :page-size="displayed.pageSize" :loading="retainedOtherKind || !!list.error.value" @update:page="page = $event" @update:page-size="pageSize = $event" in-card :compact="isCompactPagination" unit="项" :total="displayed.total" />
        </template>
      </DataTableCard>
    </div>

    <ModalDialog :open="Boolean(editing)" :prevent-close="saving"
      :title="(editing?.entry ? '编辑' : '新增') + (editing?.label ?? '')"
      :description="editing?.entry ? '更新名称后，已有记录将显示新名称。' : '输入选项名称并保存。'"
      :hide-description="!editing?.entry" @update:open="value => { if (!value) editing = undefined }">
      <form id="dictionary-entry" @submit.prevent="save">
          <Field class="gap-1.5" :data-invalid="Boolean(error)">
            <FieldLabel for="dictionary-entry-name">名称</FieldLabel>
            <Input id="dictionary-entry-name" v-model="name" maxlength="120" :disabled="saving" :aria-invalid="Boolean(error)"
              :aria-describedby="error ? 'dictionary-entry-error' : undefined" @update:model-value="error = ''" />
            <FieldError v-if="error" id="dictionary-entry-error">{{ error }}</FieldError>
          </Field>
      </form>
      <template #footer>
            <Button type="button" variant="outline" :disabled="saving" @click="editing = undefined">取消</Button>
            <Button type="submit" form="dictionary-entry" :disabled="saving">{{ saving ? '正在保存…' : '保存' }}</Button>
      </template>
    </ModalDialog>
  </WorkspacePage>
</template>
