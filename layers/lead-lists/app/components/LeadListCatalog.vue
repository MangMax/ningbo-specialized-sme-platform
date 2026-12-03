<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { FileText, ListFilter, Plus } from '@lucide/vue'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import { Button } from '#core/app/components/ui/button'
import { Badge } from '#core/app/components/ui/badge'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '#core/app/components/ui/empty'
import { Field, FieldLabel } from '#core/app/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '#core/app/components/ui/sheet'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import type { LeadCatalog, LeadVersionSummary } from '../../lib/contracts'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import { catalogFields, catalogLabels, encodeSort, parseSort, toggleSort, type SortRule } from '../../lib/table-sort'
import TableActiveSorts from '#core/app/components/TableActiveSorts.vue'
import LeadSortSettings from './LeadSortSettings.vue'
import TableSortHeading from '#core/app/components/TableSortHeading.vue'
import LeadListFacetBrowser from './LeadListFacetBrowser.vue'

const props = defineProps<{ catalog?: LeadCatalog; loading: boolean; failed: boolean }>()
const emit = defineEmits<{ register: []; retry: [] }>()
const route = useRoute()
const router = useRouter()
const viewport = useTemplateRef('catalog-rows')
const facetGroup = ref<FacetKey>('channel')
const showDrawer = ref(false)
const wide = useMediaQuery('(min-width: 64rem)')
watch(wide, value => { if (value) showDrawer.value = false })

const fields = [
  { key: 'listType', label: '名单类型', allLabel: '全部类型' },
  { key: 'channel', label: '名单来源', allLabel: '全部来源' },
  { key: 'series', label: '所属系列', allLabel: '全部系列' },
] as const
type FilterKey = typeof fields[number]['key']
type FacetKey = Exclude<FilterKey, 'series'>
const all = ':all'
const filterValue = (value: string) => value ? `value:${value}` : all

function sourceSummaryLabels(item: LeadVersionSummary) {
  if (item.sourceCount === 1) return item.sources[0]!.fileName
  return item.sources.map(source => source.sourceLabel ?? source.fileName).join('、')
}
function sourceDescription(item: LeadVersionSummary) {
  return item.sourceCount === 1 ? item.sources[0]!.fileName : `${item.sourceCount} 份原件 · ${sourceSummaryLabels(item)}`
}
function linkRatio(item: LeadVersionSummary) {
  return item.rowCount > 0 ? Math.min(100, Math.round((item.linkedRowCount / item.rowCount) * 100)) : 0
}
function queryText(key: string) {
  const value = route.query[key]
  return typeof value === 'string' ? value : ''
}

function positiveInteger(key: string, fallback: number) {
  const raw = queryText(key)
  return /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : fallback
}

const selected = computed(() => ({
  listType: queryText('listType'),
  channel: queryText('channel'),
  series: queryText('series'),
}))
const hasFilters = computed(() => Object.values(selected.value).some(Boolean))
const versions = computed(() => props.catalog?.versions ?? [])
const showFilters = computed(() => versions.value.length > 0 || hasFilters.value)
const labels = computed<Record<FilterKey, Map<string, string>>>(() => ({
  listType: new Map(props.catalog?.listTypes.map(item => [item.code, item.name])),
  channel: new Map(props.catalog?.channels.map(item => [item.code, item.name])),
  series: new Map(),
}))
const label = (key: FilterKey, code: string) => labels.value[key].get(code) ?? code
function optionsFor(key: FilterKey) {
  return [...new Set([...versions.value.map(item => item[key]), selected.value[key]].filter(Boolean))]
    .map(value => ({ value, label: label(key, value) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))
}
const seriesOptions = computed(() => optionsFor('series'))
const facetFields = fields.filter(field => field.key !== 'series')
const isMatch = (item: LeadCatalog['versions'][number], except?: FacetKey) =>
  fields.every(({ key }) => key === except || !selected.value[key] || item[key] === selected.value[key])
const facets = computed(() => facetFields.map(field => {
  let total = 0
  const counts = new Map<string, number>()
  for (const item of versions.value) {
    if (!isMatch(item, field.key)) continue
    total++
    const key = item[field.key]
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return {
    ...field, total,
    values: optionsFor(field.key).map(option => ({ ...option, count: counts.get(option.value) ?? 0 })),
  }
}))
const activeFacets = computed(() => fields.filter(field => selected.value[field.key])
  .map(field => ({ key: field.key, label: `${field.label}：${label(field.key, selected.value[field.key])}` })))
/** 已生效条件：类型、来源与系列都摊成一行 chip，系列没有常驻 chip 控件也照样可撤。 */
const catalogChips = computed(() => activeFacets.value)

type CatalogField = typeof catalogFields[number]
const { user, order, hidden, visible, configure, reset, selectUser } = useTableColumns<CatalogField>('lead-catalog', catalogFields, ['series'])
const sorts = computed<SortRule<CatalogField>[]>({
  get: () => parseSort(queryText('catalogSort'), catalogFields) ?? [],
  set: rules => update({ catalogSort: encodeSort(rules), page: undefined }),
})
function sortValue(item: LeadVersionSummary, field: CatalogField) {
  if (field === 'progress') return item.rowCount ? item.linkedRowCount / item.rowCount : 0
  if (field === 'listType' || field === 'channel') return label(field, item[field])
  return item[field]
}
const collator = new Intl.Collator('zh-CN', { numeric: true })
const filtered = computed(() => versions.value.filter(item => isMatch(item)).sort((a, b) => {
  for (const { field, direction } of sorts.value) {
    const left = sortValue(a, field)
    const right = sortValue(b, field)
    const diff = typeof left === 'number' && typeof right === 'number' ? left - right : collator.compare(String(left), String(right))
    if (diff) return direction === 'asc' ? diff : -diff
  }
  return b.acquiredOn.localeCompare(a.acquiredOn) || b.id - a.id
}))
const pageSize = computed(() => Math.min(200, positiveInteger('pageSize', 25)))
const page = computed(() => Math.min(positiveInteger('page', 1), Math.max(1, Math.ceil(filtered.value.length / pageSize.value))))
const rows = computed(() => filtered.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

function update(query: Record<string, string | undefined>) {
  void router.replace({ query: { ...route.query, ...query } })
}
function setFilter(key: FilterKey, value: string) {
  update({ [key]: value || undefined, page: undefined })
}
function setSeries(value: unknown) {
  if (typeof value !== 'string') return
  if (value === all) setFilter('series', '')
  else if (value.startsWith('value:')) setFilter('series', value.slice('value:'.length))
}
function clearFilters() {
  update({ series: undefined, channel: undefined, listType: undefined, page: undefined })
}

watch([page, pageSize, () => queryText('catalogSort'), () => selected.value.series, () => selected.value.channel, () => selected.value.listType],
  () => viewport.value?.scrollTo({ top: 0 }), { flush: 'post' })
watch(() => route.query.version, async (version, previous) => {
  if (version || typeof previous !== 'string' || !/^[1-9]\d*$/.test(previous)) return
  await nextTick()
  if (route.query.version) return
  viewport.value?.querySelector<HTMLElement>(`[data-lead-version="${previous}"]`)?.focus({ preventScroll: true })
}, { flush: 'post' })
</script>

<template>
  <!-- 宽屏「目录栏 | 结果卡」双栏；窄屏目录收进工具栏的筛选抽屉，侧栏整列隐藏。 -->
  <div
    class="grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)]"
    :class="showFilters && 'lg:grid-cols-[minmax(13rem,16rem)_minmax(0,1fr)]'"
  >
    <aside v-if="showFilters" aria-label="名单筛选侧栏" class="hidden min-h-0 min-w-0 flex-col border-r lg:flex">
      <LeadListFacetBrowser v-model:group="facetGroup" :groups="facets" :selected="selected" @select="setFilter" />
    </aside>

    <DataTableCard toolbar-class="gap-1.5 max-sm:p-2 sm:gap-2">
    <template #toolbar>
      <div class="flex min-w-0 flex-wrap items-center gap-1 sm:gap-2">
        <Sheet v-if="showFilters" v-model:open="showDrawer">
          <SheetTrigger as-child>
            <Button type="button" variant="outline" size="sm" aria-label="筛选" title="筛选" class="lg:hidden"><ListFilter aria-hidden="true" /><span class="hidden sm:inline">筛选</span></Button>
          </SheetTrigger>
          <SheetContent side="left" class="w-11/12 min-w-0 gap-0 sm:max-w-sm">
            <SheetHeader class="shrink-0 border-b px-4 py-4">
              <SheetTitle>名单筛选</SheetTitle>
              <SheetDescription class="sr-only">按名单来源和类型筛选</SheetDescription>
            </SheetHeader>
            <LeadListFacetBrowser v-model:group="facetGroup" :groups="facets" :selected="selected" @select="setFilter" />
            <div class="shrink-0 border-t p-3">
              <Button type="button" class="w-full" @click="showDrawer = false">查看 {{ filtered.length.toLocaleString('zh-CN') }} 份名单</Button>
            </div>
          </SheetContent>
        </Sheet>
        <Field v-if="showFilters" class="min-w-24 max-w-52 flex-[1_1_6rem] gap-0">
          <FieldLabel for="lead-catalog-series" class="sr-only">所属系列</FieldLabel>
          <Select :model-value="filterValue(selected.series)" @update:model-value="setSeries">
            <SelectTrigger id="lead-catalog-series" size="sm" class="w-full min-w-0 *:data-[slot=select-value]:min-w-0" aria-label="所属系列">
              <SelectValue />
            </SelectTrigger>
            <SelectContent class="max-w-(--reka-select-content-available-width)">
              <SelectItem :value="all">全部系列</SelectItem>
              <SelectItem v-for="option in seriesOptions" :key="option.value" :value="filterValue(option.value)">
                <span class="min-w-0 wrap-anywhere">{{ option.label }}</span>
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <TableColumnSettings :user="user" :order="order" :hidden="hidden" :labels="catalogLabels" :required-fields="['series']"
          @configure="configure" @reset="reset" @select-user="selectUser" />
        <LeadSortSettings v-model="sorts" :fields="catalogFields" :labels="catalogLabels" />
        <Button type="button" size="sm" class="ml-auto shrink-0" @click="emit('register')"><Plus aria-hidden="true" />新增名单</Button>
      </div>
      <TableActiveSorts v-model="sorts" :labels="catalogLabels" />
      <ActiveFilterBar compact
        aria-label="已选名单筛选条件"
        :items="catalogChips"
        @remove="key => setFilter(key as FilterKey, '')"
        @clear="clearFilters"
      />
    </template>

    <template #status>
      <TableLoadingStatus kind="ledger" :loading="loading" label="正在读取名单目录…" />
    </template>

    <TableFailureState
      v-if="failed" title="名单目录加载失败" :compact="Boolean(catalog)"
      :description="catalog ? '仍显示上次读取的名单目录。' : undefined"
      :pending="loading" @retry="emit('retry')"
    />
    <div v-if="rows.length" ref="catalog-rows" class="data-table-scroll @container" role="region" aria-label="名单目录" tabindex="0">
      <Table class="data-table w-full" aria-label="名单目录">
        <TableHeader>
          <TableRow>
            <TableHead v-for="field in visible" :key="field" scope="col" :class="{ 'text-right': field === 'progress' }"
              :aria-sort="sorts[0]?.field === field ? (sorts[0].direction === 'asc' ? 'ascending' : 'descending') : undefined">
              <TableSortHeading :field="field" :label="catalogLabels[field]" :rules="sorts"
                @sort="sorts = toggleSort(sorts, field)" />
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="item in rows" :key="item.id">
            <TableCell v-for="field in visible" :key="field" :class="field === 'series' ? 'min-w-32 whitespace-normal wrap-anywhere' : 'whitespace-nowrap'">
              <template v-if="field === 'series'">
                <div class="flex flex-wrap items-center gap-1.5">
                  <Button variant="link" as-child class="h-auto max-w-full justify-start p-0 text-left whitespace-normal font-medium">
                    <NuxtLink
                      :to="{ query: { ...route.query, version: String(item.id), exportJob: undefined } }"
                      :data-lead-version="item.id"
                      :aria-label="`查看名单：${item.series}，${item.acquiredOn}，${sourceDescription(item)}`"
                    >{{ item.series }}</NuxtLink>
                  </Button>
                  <Badge v-if="item.sourceCount > 1" variant="quiet">{{ item.sourceCount }} 份原件</Badge>
                </div>
                <p class="text-muted-foreground mt-0.5 line-clamp-1 text-xs" :title="sourceSummaryLabels(item)">{{ sourceSummaryLabels(item) }}</p>
              </template>
              <template v-else-if="field === 'listType' || field === 'channel'">{{ label(field, item[field]) }}</template>
              <template v-else-if="field === 'progress'">
                <div class="flex items-center justify-end gap-2">
                  <div class="bg-muted hidden h-1.5 w-14 shrink-0 overflow-hidden sm:block rounded-full" aria-hidden="true">
                    <div
                      class="h-full rounded-full transition-[width] duration-200 ease-snap motion-reduce:transition-none"
                      :class="item.rowCount > 0 && item.linkedRowCount === item.rowCount ? 'bg-success' : 'bg-primary'"
                      :style="{ width: `${linkRatio(item)}%` }"
                    />
                  </div>
                  <span class="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{{ item.linkedRowCount }}/{{ item.rowCount }}</span>
                </div>
              </template>
              <time v-else class="whitespace-nowrap tabular-nums" :datetime="item.acquiredOn">{{ item.acquiredOn }}</time>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
    <Empty v-else-if="catalog">
      <EmptyHeader>
        <EmptyMedia variant="icon"><FileText aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ hasFilters ? '没有符合条件的名单' : '还没有名单' }}</EmptyTitle>
      </EmptyHeader>
    </Empty>

    <template #footer>
      <TablePagination
        v-if="filtered.length" in-card :page="page" :page-size="pageSize" :total="filtered.length" unit="份"
        @update:page="update({ page: String($event) })"
        @update:page-size="update({ pageSize: String($event), page: undefined })"
      />
    </template>
    </DataTableCard>
  </div>
</template>
