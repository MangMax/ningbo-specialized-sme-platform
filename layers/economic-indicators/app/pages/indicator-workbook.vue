<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import IndicatorWorkbookSelect from '../components/IndicatorWorkbookSelect.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Field, FieldLabel } from '#core/app/components/ui/field'
import { Button } from '#core/app/components/ui/button'
import { Input } from '#core/app/components/ui/input'
import { Card, CardContent } from '#core/app/components/ui/card'
import { describeFetchError } from '#core/lib/file-content-status'
import IndicatorWorkbookFile from '../components/IndicatorWorkbookFile.vue'
import IndicatorWorkbookMapping from '../components/IndicatorWorkbookMapping.vue'
import EconomicIndicatorMaterials from '../components/EconomicIndicatorMaterials.vue'
import { displayRevenue } from '../../lib/contracts'
import { metricLabels } from '../../lib/metrics'
import type { WorkbookMapping, WorkbookPreview, WorkbookReceipt } from '../../lib/workbook'

const selected = ref('')
const basis = ref('')
const headerRow = ref(1)
const sheet = ref('')
const nameColumn = ref('')
const usccColumn = ref('')
const page = ref(1)
const pageSize = ref(25)
const columns = ref<NonNullable<WorkbookMapping['columns']>>({})
const reviewedNames = ref<Record<string, string>>({})
const identities = ref<NonNullable<WorkbookMapping['identities']>>({})
const args = computed(() => ({ fileId: Number(selected.value), basis: basis.value.trim(), sheet: sheet.value || undefined,
  nameColumn: nameColumn.value || undefined, usccColumn: usccColumn.value || undefined, headerRow: Number(headerRow.value), columns: columns.value, reviewedNames: Object.fromEntries(Object.entries(reviewedNames.value).filter(([, value]) => value.trim())), identities: identities.value }))
const preview = ref<WorkbookPreview>()
const headingOptions = computed(() => preview.value?.headings.map(h => ({ value: h.column, label: h.column + ' · ' + (h.header || '无表头') })) ?? [])
type ReviewFilter = 'all' | 'conflict' | 'pending'
const filter = ref<ReviewFilter>('all')
const pendingItems = computed(() => preview.value?.items.filter(item => item.issue) ?? [])
const conflictItems = computed(() => preview.value?.items.filter(item => item.conflict) ?? [])
const filteredItems = computed(() => filter.value === 'conflict' ? conflictItems.value
  : filter.value === 'pending' ? pendingItems.value : preview.value?.items ?? [])
const visibleItems = computed(() => filteredItems.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const reviewOptions = computed(() => [
  { key: 'all' as const, label: '全部', count: preview.value?.items.length ?? 0 },
  { key: 'conflict' as const, label: '与采用值冲突', count: conflictItems.value.length },
  { key: 'pending' as const, label: '待核对', count: pendingItems.value.length },
])
const validHeader = computed(() => Number.isInteger(Number(headerRow.value)) && Number(headerRow.value) >= 1 && Number(headerRow.value) <= 1048576)
const canPreview = computed(() => !pending.value && !!selected.value && !!basis.value.trim() && validHeader.value)
function selectFilter(value: ReviewFilter) {
  filter.value = value
  page.value = 1
}
const lastArgs = ref('')
const receipt = ref<WorkbookReceipt>()
const detail = ref<WorkbookReceipt['items'][number]>()
const pending = ref(false)
const error = ref('')
const retryCommit = ref(false)
const current = computed(() => lastArgs.value === JSON.stringify(args.value))
function selectFile(id: string) {
  selectFilter('all')
  selected.value = id
  selectSheet('')
  preview.value = undefined
  receipt.value = undefined
  error.value = ''
}
function selectSheet(name: string) {
  sheet.value = name
  nameColumn.value = ''
  usccColumn.value = ''
  reviewedNames.value = {}
  columns.value = {}
  identities.value = {}
}
async function run(commit = false, anchor?: HTMLElement) {
  if (!canPreview.value) return
  const repeat = !!preview.value && !commit
  const previousTop = anchor?.getBoundingClientRect().top
  pending.value = true
  error.value = ''
  retryCommit.value = commit
  const options = { method: 'POST' as const, headers: { 'x-economic-indicators-browser': '1' } }
  try {
    if (commit) {
      receipt.value = await $fetch<WorkbookReceipt>('/api/economic-indicators/workbook', { ...options, body: { ...args.value, signature: preview.value!.signature } })
    } else {
      preview.value = await $fetch<WorkbookPreview>('/api/economic-indicators/workbook', { ...options, body: args.value })
      page.value = Math.min(page.value, Math.max(1, Math.ceil(filteredItems.value.length / pageSize.value)))
      sheet.value = preview.value.sheet
      lastArgs.value = JSON.stringify(args.value)
      receipt.value = undefined
    }
  } catch (cause) {
    error.value = describeFetchError(cause)
    if (!commit || (cause as { statusCode?: number }).statusCode === 409) {
      lastArgs.value = ''
      retryCommit.value = false
    }
  } finally {
    pending.value = false
    await nextTick()
    if (repeat && !error.value) {
      if (anchor?.isConnected && previousTop !== undefined) {
        anchor.closest('[data-workspace-scroll]')?.scrollBy({ top: anchor.getBoundingClientRect().top - previousTop })
      } else if (anchor) document.getElementById('review-summary')?.scrollIntoView({ block: 'nearest' })
    } else document.getElementById(error.value ? 'book-error' : commit ? 'book-receipt' : 'review-summary')?.scrollIntoView({ block: 'nearest' })
  }
}
</script>
<template>
  <WorkspacePage mode="scroll" title="Excel 批量录入" description="核对工作簿中的企业和指标，登记后可逐项决定采用来源。">
    <Card><CardContent class="grid min-w-0 gap-5 py-5">
      <IndicatorWorkbookFile :selected="selected" :disabled="pending" @select="selectFile" />
      <div class="grid gap-3 sm:grid-cols-3">
        <Field><FieldLabel for="book-basis">指标口径</FieldLabel><Input id="book-basis" v-model="basis" placeholder="例如：年度实绩" :disabled="pending" /></Field>
        <Field><FieldLabel for="book-header">表头行号</FieldLabel><Input id="book-header" v-model="headerRow" type="number" min="1" max="1048576" :aria-invalid="!validHeader" :disabled="pending" /><p v-if="!validHeader" class="text-sm text-destructive">请输入 1 至 1048576 的表头行号。</p></Field>
        <Field v-if="preview"><FieldLabel>工作表</FieldLabel><IndicatorWorkbookSelect :model-value="sheet" :options="preview.sheets.map(s => ({ value: s, label: s }))" placeholder="首张工作表" ariaLabel="工作表" :disabled="pending" @update:model-value="selectSheet" /></Field>
      </div>
      <Button class="justify-self-start" variant="outline" :disabled="!canPreview" @click="run()">预检工作簿</Button>
      <TableFailureState id="book-error" v-if="error" compact title="工作簿处理失败" :description="error" @retry="run(retryCommit && current)" />
      <p v-if="pending" role="status">正在处理工作簿…</p>
      <template v-if="preview">
        <p class="break-all text-sm text-muted-foreground">预检原件 · {{ preview.material }}</p>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field><FieldLabel>企业名称列</FieldLabel><IndicatorWorkbookSelect :model-value="nameColumn" :options="headingOptions" placeholder="按表头识别企业名称" ariaLabel="企业名称列" :disabled="pending" @update:model-value="v => nameColumn = v" /></Field>
          <Field><FieldLabel>信用代码列</FieldLabel><IndicatorWorkbookSelect :model-value="usccColumn" :options="headingOptions" placeholder="按表头识别信用代码" ariaLabel="信用代码列" :disabled="pending" @update:model-value="v => usccColumn = v" /></Field>
        </div>
        <p v-if="preview.identityIssue" role="alert">{{ preview.identityIssue }}</p>
        <IndicatorWorkbookMapping id="book-mapping" :columns="preview.columns" :mapping="columns" :disabled="pending" @update="columns = $event" />
        <section class="space-y-3">
          <div id="review-summary" class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="font-medium">逐格核对</h2>
            <Button variant="outline" :disabled="!canPreview" @click="run(false, $event.currentTarget as HTMLElement)">重新预检</Button>
          </div>
          <div class="flex flex-wrap gap-2" role="group" aria-label="核对结果筛选">
            <Button v-for="option in reviewOptions" :key="option.key" :variant="filter === option.key ? 'secondary' : 'outline'" :aria-pressed="filter === option.key" @click="selectFilter(option.key)">{{ option.label }} {{ option.count }}</Button>
          </div>
          <p v-if="!current" role="status">当前显示上次预检结果，请重新预检。</p>
          <p v-if="!preview.items.length && !preview.identityIssue">未找到指标值，请核对工作表与表头行号。</p>
          <p v-if="preview.items.length && !filteredItems.length" role="status">当前筛选下没有指标项。</p>
          <article v-for="item in visibleItems" :key="item.locator" class="space-y-1 border-t py-3 text-sm">
            <h3 class="font-medium">{{ item.name || '企业名称缺失' }} · {{ item.locator }}</h3>
            <p>原件 {{ item.originalValue }} {{ item.unit }} · {{ item.metric ? metricLabels[item.metric] : '指标待定' }} · {{ item.year ?? '年度待定' }}</p>
            <p>企业匹配 · {{ item.enterpriseId ? '#' + item.enterpriseId : '待核实' }} {{ item.enterpriseName }} {{ item.uscc }}</p>
            <Field v-if="!item.enterpriseId || reviewedNames[item.row]"><FieldLabel :for="'review-' + item.locator">复核企业名称</FieldLabel>
              <Input :id="'review-' + item.locator" :model-value="reviewedNames[item.row] ?? ''" placeholder="输入基础库企业名称后重新预检" :disabled="pending" @update:model-value="v => { reviewedNames[item.row] = String(v); delete identities[item.row] }" /></Field>
            <IndicatorWorkbookSelect v-if="item.candidates.length && (!item.enterpriseId || identities[item.row])" :model-value="String(identities[item.row] ?? '')" :options="item.candidates.map(c => ({ value: String(c.id), label: c.name + ' · ' + (c.uscc ?? '#' + c.id) }))" placeholder="核对企业" :ariaLabel="item.locator + ' 企业'" :disabled="pending" @update:model-value="v => { if (!v) delete identities[item.row]; else identities[item.row] = Number(v) }" />
            <p v-if="item.current" class="break-all">当前采用 {{ displayRevenue(item.current) }} · {{ item.current.material }} · {{ item.current.locator }}</p>
            <div v-if="item.issue" class="flex flex-wrap items-center gap-2">
              <p class="text-destructive">{{ item.issue }}</p>
              <Button v-if="!current" variant="outline" :disabled="!canPreview" @click="run(false, $event.currentTarget as HTMLElement)">重新预检本批</Button>
            </div>
          </article>
          <TablePagination v-if="filteredItems.length > 25 || pageSize !== 25" :page="page" :page-size="pageSize" :total="filteredItems.length" unit="项" @update:page="page = $event" @update:page-size="v => { pageSize = v; page = 1 }" />
        </section>
        <Button class="justify-self-start" :disabled="pending || !preview.ready || !current || !!receipt" @click="run(true)">登记候选值</Button>
      </template>
      <section id="book-receipt" v-if="receipt" class="space-y-2" aria-live="polite"><h2 class="font-medium">导入回执 #{{ receipt.receiptId }}</h2>
        <div v-for="item in receipt.items" :key="item.valueId"><Button variant="link" class="h-auto whitespace-normal px-0 text-left" @click="detail = item">{{ item.name }} · {{ item.locator }} · 核对候选 #{{ item.valueId }}</Button></div>
      </section>
    </CardContent></Card>
    <EconomicIndicatorMaterials v-if="detail" :scope="{ enterpriseId: detail.enterpriseId, metric: detail.metric, year: detail.year, basis: detail.basis }" :name="detail.name" @close="detail = undefined" />
  </WorkspacePage>
</template>
