<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import SingleSelectFilter from '#core/app/components/SingleSelectFilter.vue'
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
const visibleItems = computed(() => preview.value?.items.slice((page.value - 1) * pageSize.value, page.value * pageSize.value) ?? [])
const lastArgs = ref('')
const receipt = ref<WorkbookReceipt>()
const detail = ref<WorkbookReceipt['items'][number]>()
const pending = ref(false)
const error = ref('')
const retryCommit = ref(false)
const current = computed(() => lastArgs.value === JSON.stringify(args.value))
function selectFile(id: string) {
  selected.value = id
  selectSheet('')
  preview.value = undefined
  receipt.value = undefined
  error.value = ''
}
function selectSheet(name: string) {
  sheet.value = name === 'all' ? '' : name
  nameColumn.value = ''
  usccColumn.value = ''
  reviewedNames.value = {}
  columns.value = {}
  identities.value = {}
}
async function run(commit = false) {
  if (pending.value || !args.value.fileId || !args.value.basis) return
  pending.value = true
  error.value = ''
  retryCommit.value = commit
  const options = { method: 'POST' as const, headers: { 'x-economic-indicators-browser': '1' } }
  try {
    if (commit) {
      receipt.value = await $fetch<WorkbookReceipt>('/api/economic-indicators/workbook', { ...options, body: { ...args.value, signature: preview.value!.signature } })
    } else {
      preview.value = await $fetch<WorkbookPreview>('/api/economic-indicators/workbook', { ...options, body: args.value })
      page.value = 1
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
    document.getElementById(error.value ? 'book-error' : commit ? 'book-receipt' : 'book-mapping')?.scrollIntoView({ block: 'nearest' })
  }
}
</script>
<template>
  <WorkspacePage mode="scroll" title="Excel 批量录入" description="核对工作簿中的企业和指标，登记后可逐项决定采用来源。">
    <Card><CardContent class="grid min-w-0 gap-5 py-5">
      <IndicatorWorkbookFile :selected="selected" :disabled="pending" @select="selectFile" />
      <div class="grid gap-3 sm:grid-cols-3">
        <Field><FieldLabel for="book-basis">指标口径</FieldLabel><Input id="book-basis" v-model="basis" placeholder="例如：年度实绩" :disabled="pending" /></Field>
        <Field><FieldLabel for="book-header">表头行号</FieldLabel><Input id="book-header" v-model="headerRow" type="number" min="1" :disabled="pending" /></Field>
        <Field v-if="preview"><FieldLabel>工作表</FieldLabel><SingleSelectFilter :model-value="sheet" :options="preview.sheets.map(s => ({ value: s, label: s }))" placeholder="首张工作表" ariaLabel="工作表" :disabled="pending" @update:model-value="selectSheet" /></Field>
      </div>
      <Button class="justify-self-start" variant="outline" :disabled="pending || !selected || !basis.trim()" @click="run()">预检工作簿</Button>
      <TableFailureState id="book-error" v-if="error" compact title="工作簿处理失败" :description="error" @retry="run(retryCommit && current)" />
      <p v-if="pending" role="status">正在处理工作簿…</p>
      <template v-if="preview">
        <p class="break-all text-sm text-muted-foreground">预检原件 · {{ preview.material }}</p>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field><FieldLabel>企业名称列</FieldLabel><SingleSelectFilter :model-value="nameColumn" :options="headingOptions" placeholder="按表头识别企业名称" ariaLabel="企业名称列" :disabled="pending" @update:model-value="v => nameColumn = v === 'all' ? '' : v" /></Field>
          <Field><FieldLabel>信用代码列</FieldLabel><SingleSelectFilter :model-value="usccColumn" :options="headingOptions" placeholder="按表头识别信用代码" ariaLabel="信用代码列" :disabled="pending" @update:model-value="v => usccColumn = v === 'all' ? '' : v" /></Field>
        </div>
        <p v-if="preview.identityIssue" role="alert">{{ preview.identityIssue }}</p>
        <IndicatorWorkbookMapping id="book-mapping" :columns="preview.columns" :mapping="columns" :disabled="pending" @update="columns = $event" />
        <section class="space-y-2"><h2 class="font-medium">逐格核对 · {{ preview.items.length }} 项</h2>
          <p v-if="!current" role="status">当前显示上次预检结果，请重新预检。</p>
          <p v-if="!preview.items.length">未找到指标值，请核对工作表与表头行号。</p>
          <article v-for="item in visibleItems" :key="item.locator" class="space-y-1 border-t py-3 text-sm">
            <h3 class="font-medium">{{ item.name || '企业名称缺失' }} · {{ item.locator }}</h3>
            <p>原件 {{ item.originalValue }} {{ item.unit }} · {{ item.metric ? metricLabels[item.metric] : '指标待定' }} · {{ item.year ?? '年度待定' }}</p>
            <p>企业匹配 · {{ item.enterpriseId ? '#' + item.enterpriseId : '待核实' }} {{ item.enterpriseName }} {{ item.uscc }}</p>
            <Field v-if="!item.enterpriseId || reviewedNames[item.row]"><FieldLabel :for="'review-' + item.locator">复核企业名称</FieldLabel>
              <Input :id="'review-' + item.locator" :model-value="reviewedNames[item.row] ?? ''" placeholder="输入基础库企业名称后重新预检" :disabled="pending" @update:model-value="v => { reviewedNames[item.row] = String(v); delete identities[item.row] }" /></Field>
            <SingleSelectFilter v-if="item.candidates.length && (!item.enterpriseId || identities[item.row])" :model-value="String(identities[item.row] ?? '')" :options="item.candidates.map(c => ({ value: String(c.id), label: c.name + ' · ' + (c.uscc ?? '#' + c.id) }))" placeholder="核对企业" :ariaLabel="item.locator + ' 企业'" :disabled="pending" @update:model-value="v => { if (v === 'all') delete identities[item.row]; else identities[item.row] = Number(v) }" />
            <p v-if="item.current" class="break-all">当前采用 {{ displayRevenue(item.current) }} · {{ item.current.material }} · {{ item.current.locator }}</p>
            <p v-if="item.issue" class="text-destructive">{{ item.issue }}</p>
          </article>
          <TablePagination v-if="preview.items.length > 25" :page="page" :page-size="pageSize" :total="preview.items.length" unit="项" @update:page="page = $event" @update:page-size="v => { pageSize = v; page = 1 }" />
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
