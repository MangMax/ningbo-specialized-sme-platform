<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useQuery, useQueryCache } from '@pinia/colada'
import { ArrowLeft, Check, FileText, Minus } from '@lucide/vue'
import EnterpriseBatchSupplementDrawer from '#core/app/components/enterprise-library/EnterpriseBatchSupplementDrawer.vue'
import { describeFetchError } from '#core/lib/file-content-status'
import type { BatchSupplementDecision, BatchSupplementRowInput } from '#core/lib/core/enterprise-batch-supplement'
import { captureQueryRequest, useRetainedQuerySnapshot } from '#core/app/composables/useRetainedQuerySnapshot'
import ActiveFilterBar from '#core/app/components/ActiveFilterBar.vue'
import SingleSelectFilter from '#core/app/components/SingleSelectFilter.vue'
import { matchingLeadRows } from '../../../lib/row-identity'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import { Button } from '#core/app/components/ui/button'
import { Checkbox } from '#core/app/components/ui/checkbox'
import { Badge } from '#core/app/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import type { LeadCatalog, LeadRow, LeadVersionDetail } from '../../../lib/contracts'
import LeadListRegistration from '../../components/LeadListRegistration.vue'
import LeadListCatalog from '../../components/LeadListCatalog.vue'
import LeadListExport from '../../components/LeadListExport.vue'

const route = useRoute()
const router = useRouter()
const registration = ref(false)
const queryCache = useQueryCache()
const batchLimit = 200
const selection = ref(new Map<number, LeadRow>())
const appending = ref(false)
const selecting = ref(false)
const selectionError = ref('')
const reviewing = ref<{ rows: BatchSupplementRowInput[]; versionId: number } | null>(null)
const submitting = ref(false)
const submitError = ref('')
const catalog = useQuery({
  key: () => ['lead-lists', 'versions'],
  query: () => $fetch<LeadCatalog>('/api/lead-lists/versions'), placeholderData: previous => previous,
})
const activeVersion = computed(() => {
  const raw = route.query.version
  return typeof raw === 'string' && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined
})
const catalogDestination = computed(() => ({ query: { ...route.query, version: undefined, exportJob: undefined } }))
const detailHeader = useTemplateRef('detail-header')
watch(activeVersion, () => {
  selection.value.clear()
  appending.value = false
  selectionError.value = ''
  clearFilters()
  page.value = 1
  reviewing.value = null
})
watch(activeVersion, id => {
  if (id) detailHeader.value?.focus({ preventScroll: true })
}, { flush: 'post' })
const page = ref(1)
const pageSize = ref(25)
const sourceFilter = ref('all')
const linkedFilter = ref('all')
const linkedOptions = [{ value: 'linked', label: '已关联' }, { value: 'unlinked', label: '未关联' }]
function clearFilters() {
  sourceFilter.value = linkedFilter.value = 'all'
}
watch([sourceFilter, linkedFilter, pageSize], () => { page.value = 1 }, { flush: 'sync' })
const detailParams = computed(() => ({
  page: page.value, pageSize: pageSize.value, linked: linkedFilter.value,
  sourceId: sourceFilter.value === 'all' ? undefined : Number(sourceFilter.value),
}))
type DetailParams = typeof detailParams.value
const activeRequest = computed(() => captureQueryRequest(`lead-version-${activeVersion.value}`, detailParams.value))
type DetailResult = LeadVersionDetail & { request: typeof activeRequest.value }
const detail = useQuery<DetailResult>({
  key: () => ['lead-lists', 'detail', activeVersion.value ?? 0, detailParams.value],
  query: async ({ entry }) => {
    const id = Number(entry.key[2])
    const request = captureQueryRequest(`lead-version-${id}`, entry.key[3] as DetailParams)
    const result: LeadVersionDetail = await $fetch<LeadVersionDetail>(`/api/lead-lists/versions/${id}`, { query: request.params })
    return { ...result, request }
  },
  enabled: () => Boolean(activeVersion.value),
})
const { displayed: snapshot, hasCurrentSnapshot, paginationDisabled, failureDescription } = useRetainedQuerySnapshot<DetailParams, DetailResult>(
  detail.data, detail.isLoading, detail.error, activeRequest)
const displayed = computed<DetailResult | undefined>(() => snapshot.value)
const identities = useQuery({
  key: () => ['lead-lists', 'identities', activeVersion.value ?? 0],
  query: ({ entry }) => $fetch<[string, number][]>(`/api/lead-lists/versions/${entry.key[2]}/identities`),
  enabled: () => Boolean(activeVersion.value),
})
const identityCounts = computed(() => new Map(identities.data.value))
const sourceNames = computed(() => new Map(displayed.value?.sources.map(s => [s.id, s.sourceLabel ?? s.fileName])))
const sourceOptions = computed(() => [...sourceNames.value].map(([id, label]) => ({ value: String(id), label })))
const activeFilters = computed(() => [
  ...(sourceFilter.value === 'all' ? [] : [{ key: 'source', label: '原件：' + sourceNames.value.get(Number(sourceFilter.value)) }]),
  ...(linkedFilter.value === 'all' ? [] : [{ key: 'linked', label: '关联状态：' + linkedOptions.find(o => o.value === linkedFilter.value)?.label }]),
])
const tableScroll = useTemplateRef('lead-rows')
const visibleRows = computed(() => displayed.value?.rows ?? [])
watch(displayed, result => {
  tableScroll.value?.scrollTo({ top: 0 })
  if (!result || !hasCurrentSnapshot.value) return
  page.value = result.page
  for (const row of result.rows) if (row.enterpriseId !== null) selection.value.delete(row.id)
})
const showingActive = computed(() => hasCurrentSnapshot.value && displayed.value?.id === activeVersion.value)
const canSupplement = computed(() => showingActive.value && !detail.isLoading.value && !detail.error.value && !submitting.value && !selecting.value)
const unlinkedCount = computed(() => (displayed.value?.rowCount ?? 0) - (displayed.value?.linkedRowCount ?? 0))
const selectedRows = computed(() => [...selection.value.values()])
const unlinkedOnPage = computed(() => visibleRows.value.filter(row => row.enterpriseId === null))
const pageSelection = computed(() => {
  const count = unlinkedOnPage.value.filter(row => selection.value.has(row.id)).length
  if (!count) return false
  return count === unlinkedOnPage.value.length ? true : 'indeterminate'
})
function selectRows(rows: LeadRow[], checked: boolean) {
  for (const row of rows) {
    if (!checked) selection.value.delete(row.id)
    else if (selection.value.size < batchLimit) selection.value.set(row.id, row)
  }
}
async function selectVersion() {
  const id = activeVersion.value
  selecting.value = true
  selectionError.value = ''
  try {
    const result = await $fetch<LeadVersionDetail>(`/api/lead-lists/versions/${id}`, { query: { linked: 'unlinked', page: 1, pageSize: batchLimit } })
    if (activeVersion.value === id) selection.value = new Map(result.rows.map(row => [row.id, row]))
  } catch (cause) {
    if (activeVersion.value === id) selectionError.value = describeFetchError(cause, '读取未关联行失败，请重试。')
  } finally { selecting.value = false }
}
function appended() {
  void queryCache.invalidateQueries({ key: ['lead-lists', 'detail', activeVersion.value!] })
  void identities.refetch()
  void catalog.refetch()
}

function openSupplement(rows: LeadRow[]) {
  if (!canSupplement.value || !activeVersion.value || !rows.length) return
  submitError.value = ''
  reviewing.value = {
    versionId: activeVersion.value,
    rows: rows.map(({ id, sourceId, rowNumber, name, uscc, district, note }) => ({
      key: String(id), label: `${(displayed.value?.sourceCount ?? 0) > 1 ? sourceNames.value.get(sourceId) + ' · ' : ''}第 ${rowNumber} 行 · ${name}`, name, uscc, district, note,
    })),
  }
}

const sourceLabels = computed(() => new Map(catalog.data.value?.channels.map(item => [item.code, item.name])))
const listTypeLabels = computed(() => new Map(catalog.data.value?.listTypes.map(item => [item.code, item.name])))

function navigate(id: number) {
  if (Number.isSafeInteger(id) && id > 0) void router.push({ query: { ...route.query, version: String(id), exportJob: undefined } })
}
function registered(id: number) {
  navigate(id)
  void catalog.refetch()
}
const supplementErrors: Record<string, string> = {
  existing_subject: '该企业已在基础库，请使用「手动查询企业」选择关联企业。',
  enterprise_changed: '企业资料已变更，请重新查询后再提交。',
  uscc_taken: '该信用代码已由另一家企业使用，请核对后重试。',
  identity_conflict: '该企业名称已由另一家企业使用，请核对后重试。',
}

async function supplement(decisions: BatchSupplementDecision[]) {
  const review = reviewing.value
  if (!review || submitting.value || review.versionId !== activeVersion.value) return
  submitting.value = true
  submitError.value = ''
  try {
    const payload = decisions.map(({ key, ...decision }) => ({ ...decision, rowId: Number(key) }))
    const result = await $fetch<{ rows: { rowId: number; enterpriseId: number }[] }>(
      `/api/lead-lists/versions/${review.versionId}/supplement`, {
        method: 'POST', headers: { 'X-Lead-List-Browser': '1' },
        body: { decisions: payload },
      },
    )
    void queryCache.invalidateQueries({ key: ['enterprise-library', 'results'] })
    for (const id of new Set(result.rows.map(row => row.enterpriseId))) {
      void queryCache.invalidateQueries({ key: ['enterprise-library', 'sources', id] })
      void queryCache.invalidateQueries({ key: ['enterprise-library', 'details', id] })
    }

    if (reviewing.value === review) reviewing.value = null
    if (activeVersion.value === review.versionId) for (const row of result.rows) selection.value.delete(row.rowId)
    void queryCache.invalidateQueries({ key: ['lead-lists', 'detail', review.versionId] })
    void catalog.refetch()
  } catch (cause) {
    if (reviewing.value === review) {
      const code = (cause as { data?: { data?: { code?: string } } })?.data?.data?.code
      submitError.value = (code && supplementErrors[code]) || describeFetchError(cause, '补充失败，请重试。')
    }
  } finally {
    submitting.value = false
  }
}
useHead({ title: '线索名单' })
</script>

<template>
  <WorkspacePage title="线索名单">
    <LeadListRegistration v-if="catalog.data.value" v-model:open="registration" :catalog="catalog.data.value" @registered="registered" />
    <LeadListCatalog
      v-show="!activeVersion"
      :catalog="catalog.data.value" :loading="catalog.isLoading.value" :failed="Boolean(catalog.error.value)"
      @register="registration = true" @retry="catalog.refetch()"
    />
    <DataTableCard v-if="activeVersion">
      <template #status>
        <TableLoadingStatus kind="ledger" :loading="detail.isLoading.value" label="正在读取名单…" />
      </template>

      <template #toolbar>
        <div ref="detail-header" tabindex="-1" class="outline-none">
          <Button as-child variant="ghost" size="sm">
            <NuxtLink :to="catalogDestination" replace><ArrowLeft aria-hidden="true" />返回名单目录</NuxtLink>
          </Button>
        </div>
      </template>

      <TableFailureState v-if="catalog.error.value" title="名单目录加载失败" compact :pending="catalog.isLoading.value" @retry="catalog.refetch()" />
      <TableFailureState v-if="detail.error.value" title="名单详情加载失败" :compact="Boolean(displayed)" :description="failureDescription ?? (displayed ? '仍显示上次成功读取的名单。' : undefined)" :pending="detail.isLoading.value" @retry="detail.refetch()" />
      <template v-if="displayed">
        <div class="flex shrink-0 flex-col gap-2 border-b px-4 py-4">
          <h2 class="wrap-anywhere text-base leading-none font-semibold tracking-tight">{{ displayed.series }} · {{ displayed.acquiredOn }}</h2>
          <div class="flex flex-wrap items-center gap-2">
            <Badge variant="outline">类型 {{ listTypeLabels.get(displayed.listType) ?? displayed.listType }}</Badge>
            <Badge variant="outline">来源 {{ sourceLabels.get(displayed.channel) ?? displayed.channel }}</Badge>
            <Button size="sm" variant="outline" :disabled="!canSupplement" @click="appending = true">追加原件与行</Button>
          </div>
          <ul class="max-h-36 overflow-y-auto">
            <li v-for="source in displayed.sources" :key="source.id" class="flex flex-wrap items-center gap-x-2 text-sm">
              <Button variant="ghost" size="sm" class="h-auto max-w-full whitespace-normal" @click="sourceFilter = String(source.id)">
                <span class="wrap-anywhere">{{ source.sourceLabel ? source.sourceLabel + ' · ' : '' }}{{ source.fileName }}</span>
              </Button>
              <span class="text-muted-foreground">{{ source.acquiredOn }} · 已关联 {{ source.linkedRowCount }}/{{ source.rowCount }}</span>
              <Button v-if="source.fileAvailable" variant="link" size="sm" as-child>
                <a :href="`/api/lead-lists/versions/${displayed.id}/sources/${source.id}/download`" :aria-label="`下载${source.fileName}`" download><FileText />下载</a>
              </Button>
              <span v-else>原文件已移出</span>
            </li>
          </ul>
          <LeadListRegistration v-if="appending && catalog.data.value" :key="displayed.id" v-model:open="appending"
            :version="displayed" :catalog="catalog.data.value" :identity-counts="identityCounts" @registered="appended" />
          <LeadListExport :key="displayed.id" :version-id="displayed.id" :disabled="!showingActive || Boolean(detail.error.value)" />
        </div>
        <div class="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
          <SingleSelectFilter v-model="sourceFilter" :options="sourceOptions" placeholder="全部原件" ariaLabel="按原件筛选" class="h-8" />
          <SingleSelectFilter v-model="linkedFilter" :options="linkedOptions" placeholder="全部关联状态" ariaLabel="按关联状态筛选" class="h-8" />
          <ActiveFilterBar :items="activeFilters" @remove="key => key === 'source' ? sourceFilter = 'all' : linkedFilter = 'all'" @clear="clearFilters" />
        </div>
        <TableFailureState v-if="identities.error.value" title="重复企业提示加载失败" compact @retry="identities.refetch()" />
        <TableFailureState v-if="selectionError" :title="selectionError" compact @retry="selectVersion" />
        <div v-if="unlinkedCount || selectedRows.length" class="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
          <span role="status" class="mr-auto text-sm text-muted-foreground">
            已选 {{ selectedRows.length }} 行<span v-if="unlinkedCount > batchLimit"> · 每批最多 {{ batchLimit }} 行</span>
          </span>
          <Button variant="outline" size="sm" :disabled="!canSupplement" @click="selectVersion">
            {{ unlinkedCount > batchLimit ? `选择前 ${batchLimit} 行` : '全选本版本未关联行' }}
          </Button>
          <Button v-if="selectedRows.length" variant="ghost" size="sm" :disabled="submitting" @click="selection.clear()">清除选择</Button>
          <Button v-if="selectedRows.length" size="sm" :disabled="!canSupplement" @click="openSupplement(selectedRows)">
            批量补充到基础库（{{ selectedRows.length }}）
          </Button>
        </div>
        <div ref="lead-rows" class="data-table-scroll" role="region" aria-label="名单企业" tabindex="0">
          <Table class="data-table table-fixed sm:min-w-[700px]">
            <TableHeader><TableRow>
              <TableHead scope="col" class="w-10 text-center">
                <Checkbox aria-label="全选本页未关联行" :model-value="pageSelection"
                  :disabled="!canSupplement || !unlinkedOnPage.length || (selection.size >= batchLimit && pageSelection === false)"
                  @update:model-value="selectRows(unlinkedOnPage, $event === true)">
                  <Minus v-if="pageSelection === 'indeterminate'" class="size-3.5" />
                  <Check v-else class="size-3.5" />
                </Checkbox>
              </TableHead>
              <TableHead v-if="displayed.sourceCount > 1" class="hidden sm:table-cell">来源原件</TableHead><TableHead class="w-14">序号</TableHead><TableHead>企业名称</TableHead><TableHead class="hidden w-44 sm:table-cell">统一社会信用代码</TableHead><TableHead class="hidden w-24 sm:table-cell">区县</TableHead><TableHead class="hidden sm:table-cell">备注</TableHead><TableHead class="w-20">基础库</TableHead></TableRow></TableHeader>
            <TableBody><TableRow v-if="!visibleRows.length"><TableCell colspan="8" class="text-center text-muted-foreground">没有符合条件的名单行</TableCell></TableRow><TableRow v-for="item in visibleRows" :key="item.id">
              <TableCell class="text-center">
                <Checkbox :aria-label="`选择第 ${item.rowNumber} 行：${item.name}`" :model-value="selection.has(item.id)"
                  :disabled="!canSupplement || item.enterpriseId !== null || (selection.size >= batchLimit && !selection.has(item.id))"
                  @update:model-value="selectRows([item], $event === true)" />
              </TableCell>
              <TableCell v-if="displayed.sourceCount > 1" class="hidden whitespace-normal wrap-anywhere sm:table-cell">{{ sourceNames.get(item.sourceId) }}</TableCell>
              <TableCell>{{ item.rowNumber }}</TableCell>
              <TableCell class="whitespace-normal wrap-anywhere">
                <div class="font-medium">{{ item.name }}</div>
                <small v-if="matchingLeadRows(identityCounts, item) > 1" class="text-muted-foreground">本期重复企业</small>
                <dl v-if="displayed.sourceCount > 1 || item.uscc || item.district || item.note" class="text-muted-foreground mt-1 space-y-0.5 text-xs sm:hidden">
                  <div v-if="displayed.sourceCount > 1"><dt class="sr-only">来源原件</dt><dd>{{ sourceNames.get(item.sourceId) }}</dd></div>
                  <div v-if="item.uscc"><dt class="sr-only">统一社会信用代码</dt><dd class="font-mono">{{ item.uscc }}</dd></div>
                  <div v-if="item.district"><dt class="sr-only">区县</dt><dd>{{ item.district }}</dd></div>
                  <div v-if="item.note"><dt class="sr-only">备注</dt><dd>{{ item.note }}</dd></div>
                </dl>
              </TableCell>
              <TableCell class="hidden whitespace-normal wrap-anywhere sm:table-cell">{{ item.uscc ?? '—' }}</TableCell>
              <TableCell class="hidden whitespace-normal sm:table-cell">{{ item.district ?? '—' }}</TableCell>
              <TableCell class="hidden whitespace-normal wrap-anywhere sm:table-cell">{{ item.note ?? '—' }}</TableCell>
              <TableCell>
                <Badge v-if="item.enterpriseId" variant="secondary">已关联</Badge>
                <Button v-else variant="ghost" size="sm" :disabled="!canSupplement" :aria-label="`补充企业基础库：${item.name}`" @click="openSupplement([item])">补充</Button>
              </TableCell>
            </TableRow></TableBody>
          </Table>
        </div>
      </template>

      <template #footer>
        <TablePagination
          v-if="displayed && displayed.total > 0" in-card :page="displayed.page" :page-size="displayed.pageSize" :total="displayed.total"
          :loading="paginationDisabled" unit="家"
          @update:page="page = $event" @update:page-size="pageSize = $event"
        />
      </template>
    </DataTableCard>
    <EnterpriseBatchSupplementDrawer
      v-if="reviewing" :open="true" :rows="reviewing.rows" :submitting="submitting" :submit-error="submitError"
      @update:open="reviewing = null" @submit="supplement"
    />
  </WorkspacePage>
</template>
