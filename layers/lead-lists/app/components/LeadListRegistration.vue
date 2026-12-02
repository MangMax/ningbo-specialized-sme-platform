<script setup lang="ts">
import { computed, nextTick, ref, watch, type ComponentPublicInstance } from 'vue'
import { getLocalTimeZone, today } from '@internationalized/date'
import { useQuery } from '@pinia/colada'
import { useDebounce } from '@vueuse/core'
import { AlertTriangle, Check, ChevronLeft, ChevronRight, ExternalLink, FileText, Plus, RefreshCw, Search, X } from '@lucide/vue'
import DatePicker from '#core/app/components/DatePicker.vue'
import { Alert, AlertDescription } from '#core/app/components/ui/alert'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Card, CardContent, CardHeader } from '#core/app/components/ui/card'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import { DialogFooter } from '#core/app/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { Pagination, PaginationContent, PaginationNext, PaginationPrevious } from '#core/app/components/ui/pagination'
import { Select, SelectContent, SelectGroup, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { describeFetchError } from '#core/lib/file-content-status'
import { matchingLeadRows } from '../../lib/row-identity'
import { appendInput, versionInput, type LeadCatalog, type LeadVersionSummary } from '../../lib/contracts'
import type { LeadImport } from '../../lib/import-rows'
import LeadListRowImport from './LeadListRowImport.vue'

type OriginalFile = { id: number; displayName: string; relPath: string }
type Step = 'source' | 'rows' | 'confirm'
const props = defineProps<{ catalog: LeadCatalog; version?: LeadVersionSummary; identityCounts?: Map<string, number> }>()
const emit = defineEmits<{ registered: [id: number] }>()
const open = defineModel<boolean>('open', { required: true })
const step = ref<Step>('source')
const newSeriesOption = 'create'
const seriesOption = ref(props.catalog.versions.length ? '' : newSeriesOption)
const newSeriesName = ref('')
const existingSeries = computed(() => [...new Set(props.catalog.versions.map(version => version.series))])
const isCreatingSeries = computed(() => !existingSeries.value.length || seriesOption.value === newSeriesOption)
const series = computed(() => isCreatingSeries.value
  ? newSeriesName.value.trim()
  : existingSeries.value.find(name => `series:${name}` === seriesOption.value) ?? '')
const channel = ref('')
const listType = ref('')
const acquiredOn = ref('')
const search = ref('')
type Draft = { file: OriginalFile; label: string; date: string; imported: LeadImport | null; reading: boolean }
const drafts = ref<Draft[]>([])
const picking = ref(true)
const activeDraftId = ref<number>()
const activeDraft = computed(() => drafts.value.find(d => d.file.id === activeDraftId.value) ?? drafts.value[0])
const readingRows = computed(() => drafts.value.some(draft => draft.reading))
const existingFileIds = computed(() => new Set(props.version?.sources.map(s => s.fileId) ?? []))
function defaultAppendDate() {
  return props.version ? today(getLocalTimeZone()).toString() : ''
}
function sourceWorkbook(file: OriginalFile) {
  const name = file.relPath.split('/').at(-1)
  return name && /\.xlsx$/i.test(name) ? { id: file.id, name } : undefined
}
function duplicateRows(draft: Draft) {
  return draft.imported?.rows.filter(row => props.identityCounts && matchingLeadRows(props.identityCounts, row) > 0).map(row => row.rowNumber) ?? []
}
const saving = ref(false)
const error = ref('')
const errorSummary = ref<ComponentPublicInstance>()
const stepBody = ref<HTMLElement>()
const query = useDebounce(search, 250)
const page = ref(1)
const pageSize = 10
const files = useQuery({
  key: () => ['lead-lists', 'source-files', query.value.trim(), page.value] as const,
  query: ({ entry }) => $fetch<{ rows: OriginalFile[]; total: number }>('/api/file-library', {
    query: { q: entry.key[2], page: entry.key[3], pageSize },
  }),
  enabled: () => open.value && step.value === 'source' && picking.value,
})
const loadingFiles = computed(() => search.value.trim() !== query.value.trim() || files.isLoading.value)
const firstFileNumber = computed(() => (page.value - 1) * pageSize + 1)
const selectedChannel = computed(() => props.catalog.channels.find(item => item.code === (props.version?.channel ?? channel.value))?.name)
const selectedType = computed(() => props.catalog.listTypes.find(item => item.code === (props.version?.listType ?? listType.value))?.name)

watch(query, () => { page.value = 1 })

function directory(file: OriginalFile) {
  return file.relPath.slice(0, Math.max(0, file.relPath.lastIndexOf('/')))
}
function chooseFile(file: OriginalFile) {
  if (drafts.value.some(item => item.file.id === file.id)) return
  drafts.value.push({ file, label: '', date: defaultAppendDate(), imported: null, reading: false })
  activeDraftId.value = file.id
  error.value = ''
}
function removeFile(id: number) {
  drafts.value = drafts.value.filter(item => item.file.id !== id)
  if (activeDraftId.value === id) activeDraftId.value = drafts.value[0]?.file.id
  if (!drafts.value.length) picking.value = true
}
function showStep(value: Step) {
  error.value = ''
  if (value === 'rows' && (!activeDraftId.value || !drafts.value.some(d => d.file.id === activeDraftId.value))) {
    activeDraftId.value = drafts.value[0]?.file.id
  }
  step.value = value
  void nextTick(() => {
    if (stepBody.value) stepBody.value.scrollTop = 0
    stepBody.value?.querySelector<HTMLElement>(`[data-lead-step="${value}"] h2`)?.focus()
  })
}
function fail(message: string) {
  error.value = message
  void nextTick(() => (errorSummary.value?.$el as HTMLElement | undefined)?.focus())
}

async function advance() {
  if (saving.value || readingRows.value) return
  if (step.value === 'source') {
    if (!drafts.value.length) { fail('请选择原文件。'); return }
    if (!props.version && (!series.value || !channel.value || !listType.value || !acquiredOn.value)) {
      fail('请填完整所属系列、获取日期、名单来源和名单类型。')
      return
    }
    if (props.version && drafts.value.some(draft => !draft.date)) { fail('请确认每份原件的实收日期。'); return }
    if (!props.version && isCreatingSeries.value && existingSeries.value.includes(series.value)) {
      fail('已有同名系列，请从列表中选择。')
      return
    }
    showStep('rows')
    return
  }
  if (step.value === 'rows') {
    if (drafts.value.some(draft => !draft.imported)) { fail('请导入或粘贴名单并查看预览。'); return }
    showStep('confirm')
    return
  }
  const sources = drafts.value.map(draft => ({ fileId: draft.file.id, sourceLabel: draft.label.trim() || undefined,
    acquiredOn: draft.date || undefined, rows: draft.imported?.rows }))
  const result = props.version ? appendInput.safeParse({ sources }) : versionInput.safeParse({
    series: series.value, channel: channel.value, listType: listType.value, acquiredOn: acquiredOn.value, sources,
  })
  if (!result.success) { fail(result.error.issues[0]?.message ?? '请返回检查原件与名单。'); return }
  error.value = ''
  saving.value = true
  try {
    const response = await $fetch<{ id: number }>(props.version ? `/api/lead-lists/versions/${props.version.id}/sources` : '/api/lead-lists/versions/browser-create', {
      method: 'POST', headers: { 'x-lead-list-browser': '1' }, body: result.data,
    })
    open.value = false
    step.value = 'source'
    seriesOption.value = newSeriesName.value = channel.value = listType.value = acquiredOn.value = search.value = ''
    drafts.value = []
    picking.value = true
    page.value = 1
    emit('registered', response.id)
  } catch (cause) {
    fail(describeFetchError(cause, '名单保存失败，请重试。'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <ModalDialog
    :open="open"
    :title="version ? '追加原件与行' : '新增名单'"
    description="选择原件，预览名单，然后保存。"
    hide-description
    size="lg"
    :prevent-close="saving || readingRows"
    bare-body
    @update:open="value => { if (!saving && !readingRows) open = value }"
  >
    <template #header-extra>
      <ol :aria-label="version ? '追加原件进度' : '新增名单进度'" class="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <li :aria-current="step === 'source' ? 'step' : undefined" class="aria-[current=step]:text-primary aria-[current=step]:font-semibold">1. 原件与资料</li>
        <li :aria-current="step === 'rows' ? 'step' : undefined" class="aria-[current=step]:text-primary aria-[current=step]:font-semibold">2. 名单预览</li>
        <li :aria-current="step === 'confirm' ? 'step' : undefined" class="aria-[current=step]:text-primary aria-[current=step]:font-semibold">3. 确认保存</li>
      </ol>
    </template>
    <form class="flex min-h-0 flex-1 flex-col" novalidate @submit.prevent="advance">
      <div ref="stepBody" class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
          <section v-if="step === 'source'" data-lead-step="source" class="space-y-4">
            <Card class="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
              <CardHeader class="flex-row flex-wrap items-center justify-between gap-2 space-y-0 border-b bg-muted/30 px-3 py-2.5">
                <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <h2 tabindex="-1" class="text-sm font-semibold outline-none">{{ drafts.length ? `已选原件（${drafts.length}）` : '选择原文件' }}</h2>
                  <span v-if="!drafts.length" class="text-xs text-muted-foreground">支持连续点选多份</span>
                  <Button v-if="drafts.length && drafts.length < 50" type="button" variant="ghost" size="sm" class="h-7 px-2 text-xs text-primary" @click="picking = !picking">
                    {{ picking ? '收起文件库' : '继续添加原件' }}
                  </Button>
                </div>
                <div v-if="picking" class="flex items-center gap-1.5">
                  <Button type="button" variant="ghost" size="icon-sm" aria-label="刷新文件列表"
                    :disabled="loadingFiles" @click="files.refetch()"><RefreshCw aria-hidden="true" /></Button>
                  <Button as-child variant="outline" size="sm">
                    <NuxtLink to="/files" target="_blank" rel="noopener">文件库上传<ExternalLink aria-hidden="true" /></NuxtLink>
                  </Button>
                </div>
              </CardHeader>
              <div v-if="drafts.length" class="divide-y">
                <div v-for="draft in drafts" :key="draft.file.id" class="grid min-w-0 gap-2.5 px-3 py-3 sm:grid-cols-2">
                  <div class="flex items-center gap-2 sm:col-span-2">
                    <FileText class="text-primary size-4 shrink-0" aria-hidden="true" />
                    <span class="min-w-0 flex-1 wrap-anywhere text-sm font-medium">{{ draft.file.displayName }}</span>
                    <Button type="button" variant="ghost" size="icon-sm" :aria-label="`移除 ${draft.file.displayName}`" @click="removeFile(draft.file.id)">
                      <X class="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                  <Field class="gap-1"><FieldLabel :for="`lead-label-${draft.file.id}`" class="text-xs text-muted-foreground">来源标签（选填）</FieldLabel>
                    <Input :id="`lead-label-${draft.file.id}`" v-model="draft.label" maxlength="120" class="text-base sm:text-sm" placeholder="如：鄞州区、北仑区" />
                  </Field>
                  <Field class="gap-1"><FieldLabel :for="`lead-received-${draft.file.id}`" class="text-xs text-muted-foreground">实收日期{{ version ? '' : '（默认版本日期）' }}</FieldLabel>
                    <DatePicker :id="`lead-received-${draft.file.id}`" v-model="draft.date" label="原件实收日期" class="w-full" />
                  </Field>
                </div>
              </div>
              <CardContent v-if="picking" class="flex min-w-0 flex-col gap-2 px-3 py-3" :class="drafts.length ? 'border-t bg-muted/15' : ''">
                <div class="relative">
                  <Search class="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" aria-hidden="true" />
                  <Input id="lead-file-search" v-model="search" aria-label="搜索原文件" class="pl-9 text-base sm:text-sm"
                    placeholder="搜索文件名关键词" @keydown.enter.prevent />
                </div>
                <p v-if="loadingFiles" role="status" class="text-muted-foreground py-3 text-sm">正在查找文件…</p>
                <Alert v-else-if="files.error.value" variant="destructive">
                  <AlertDescription class="flex flex-wrap items-center gap-2">
                    文件列表加载失败。
                    <Button type="button" variant="outline" size="sm" @click="files.refetch()">重新加载</Button>
                  </AlertDescription>
                </Alert>
                <p v-else-if="!files.data.value?.rows.length" role="status" class="text-muted-foreground py-3 text-sm">没有匹配的文件。</p>
                <ul v-else aria-label="匹配的原文件" class="max-h-44 min-w-0 space-y-0.5 overflow-y-auto overscroll-contain p-0.5">
                    <li v-for="file in files.data.value.rows" :key="file.id" class="min-w-0">
                      <Button
                        type="button"
                        variant="ghost"
                        class="h-auto w-full min-w-0 justify-start gap-2.5 px-2 py-2 text-left whitespace-normal"
                        :class="drafts.some(draft => draft.file.id === file.id) ? 'bg-accent/60' : ''"
                        :disabled="existingFileIds.has(file.id) || drafts.some(draft => draft.file.id === file.id)"
                        @click="chooseFile(file)"
                      >
                        <Check v-if="drafts.some(draft => draft.file.id === file.id)" class="text-primary mt-0.5 size-4 shrink-0 self-start" aria-hidden="true" />
                        <FileText v-else class="text-muted-foreground mt-0.5 size-4 shrink-0 self-start" aria-hidden="true" />
                        <span class="min-w-0 flex-1 space-y-0.5">
                          <span class="block wrap-anywhere text-sm">{{ file.displayName }}</span>
                          <span v-if="directory(file)" class="text-muted-foreground block wrap-anywhere text-xs font-normal">{{ directory(file) }}</span>
                        </span>
                        <Badge v-if="existingFileIds.has(file.id)" variant="quiet" class="shrink-0">已在本期</Badge>
                        <Badge v-else-if="drafts.some(draft => draft.file.id === file.id)" variant="info" class="shrink-0">已选</Badge>
                        <Plus v-else class="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
                      </Button>
                    </li>
                </ul>
              </CardContent>
              <CardContent v-if="picking && !loadingFiles && !files.error.value && files.data.value && files.data.value.total > pageSize"
                class="flex flex-wrap items-center gap-2 border-t px-3 py-1.5">
                <span class="text-muted-foreground mr-auto text-xs tabular-nums">
                  {{ firstFileNumber }}–{{ firstFileNumber + files.data.value.rows.length - 1 }} / {{ files.data.value.total }} 个
                </span>
                <Pagination v-model:page="page" :items-per-page="pageSize" :total="files.data.value.total" aria-label="原文件分页" class="mx-0 w-auto">
                  <PaginationContent>
                    <PaginationPrevious type="button" size="sm" aria-label="上一页"><ChevronLeft aria-hidden="true" /></PaginationPrevious>
                    <PaginationNext type="button" size="sm" aria-label="下一页"><ChevronRight aria-hidden="true" /></PaginationNext>
                  </PaginationContent>
                </Pagination>
              </CardContent>
            </Card>
            <FieldGroup v-if="!version" class="grid gap-4 sm:grid-cols-2">
              <Field class="gap-1.5">
                <FieldLabel :for="existingSeries.length ? 'lead-series' : 'lead-series-name'">所属系列</FieldLabel>
                <Select v-if="existingSeries.length" v-model="seriesOption">
                  <SelectTrigger id="lead-series" class="w-full min-w-0 *:data-[slot=select-value]:min-w-0">
                    <SelectValue placeholder="选择系列" />
                  </SelectTrigger>
                  <SelectContent class="w-(--reka-select-trigger-width) max-w-(--reka-select-content-available-width)">
                    <SelectGroup>
                      <SelectItem v-for="name in existingSeries" :key="name" :value="`series:${name}`">
                        <span class="min-w-0 wrap-anywhere">{{ name }}</span>
                      </SelectItem>
                    </SelectGroup>
                    <SelectSeparator />
                    <SelectGroup><SelectItem :value="newSeriesOption">新建系列</SelectItem></SelectGroup>
                  </SelectContent>
                </Select>
                <template v-if="isCreatingSeries">
                  <FieldLabel v-if="existingSeries.length" for="lead-series-name">新系列名称</FieldLabel>
                  <Input id="lead-series-name" v-model="newSeriesName" maxlength="120" required placeholder="例如：年度企业走访" />
                </template>
              </Field>
              <Field class="gap-1.5">
                <FieldLabel for="lead-date">获取日期</FieldLabel>
                <DatePicker id="lead-date" v-model="acquiredOn" label="获取日期" size="default" class="w-full" />
              </Field>
              <Field class="gap-1.5">
                <FieldLabel for="lead-channel">名单来源</FieldLabel>
                <Select v-model="channel" required>
                  <SelectTrigger id="lead-channel" class="w-full"><SelectValue placeholder="选择名单来源" /></SelectTrigger>
                  <SelectContent><SelectGroup><SelectItem v-for="item in props.catalog.channels" :key="item.code" :value="item.code">{{ item.name }}</SelectItem></SelectGroup></SelectContent>
                </Select>
              </Field>
              <Field class="gap-1.5">
                <FieldLabel for="lead-type">名单类型</FieldLabel>
                <Select v-model="listType" required>
                  <SelectTrigger id="lead-type" class="w-full"><SelectValue placeholder="选择名单类型" /></SelectTrigger>
                  <SelectContent><SelectGroup><SelectItem v-for="item in props.catalog.listTypes" :key="item.code" :value="item.code">{{ item.name }}</SelectItem></SelectGroup></SelectContent>
                </Select>
              </Field>
            </FieldGroup>
          </section>
          <section v-show="step === 'rows'" data-lead-step="rows" class="space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 tabindex="-1" class="text-sm font-semibold outline-none">
                {{ drafts.length > 1 ? `逐件导入名单（已就绪 ${drafts.filter(d => d.imported).length}/${drafts.length}）` : (activeDraft?.label || activeDraft?.file.displayName || '核对后的名单') }}
              </h2>
            </div>
            <div v-if="drafts.length > 1" class="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label="切换待导入原件">
              <Button
                v-for="draft in drafts"
                :key="draft.file.id"
                type="button"
                role="tab"
                size="sm"
                variant="outline"
                class="h-8 shrink-0 gap-1.5 rounded-sm px-2.5 text-xs"
                :aria-selected="activeDraft?.file.id === draft.file.id"
                :class="activeDraft?.file.id === draft.file.id ? 'border-primary/40 bg-accent text-primary font-medium' : 'border-border bg-background text-muted-foreground hover:text-foreground'"
                @click="activeDraftId = draft.file.id"
              >
                <Check v-if="draft.imported" class="text-success size-3.5 shrink-0" aria-hidden="true" />
                <span class="max-w-36 truncate">{{ draft.label || draft.file.displayName }}</span>
                <span v-if="draft.imported" class="tabular-nums opacity-80">({{ draft.imported.rows.length }})</span>
              </Button>
            </div>
            <div v-for="draft in drafts" v-show="activeDraft?.file.id === draft.file.id" :key="draft.file.id" class="space-y-2.5">
              <LeadListRowImport v-model="draft.imported" v-model:reading="draft.reading" :source-workbook="sourceWorkbook(draft.file)" />
              <div
                v-if="duplicateRows(draft).length"
                role="status"
                class="border-warning-border bg-warning-bg text-foreground flex items-start gap-2 rounded-md border px-3 py-2 text-xs"
              >
                <AlertTriangle class="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>发现 {{ duplicateRows(draft).length }} 行与本期已有企业重复（原行：{{ duplicateRows(draft).join('、') }}）。保存后将保留原行并在列表标示，不会覆盖已有核对。</span>
              </div>
            </div>
          </section>
          <section v-if="step === 'confirm'" data-lead-step="confirm" class="space-y-4">
            <h2 tabindex="-1" class="text-sm font-semibold outline-none">核对名单资料</h2>
            <dl class="grid min-w-0 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <div class="space-y-1"><dt class="text-xs text-muted-foreground">所属系列</dt><dd class="wrap-anywhere font-medium">{{ version?.series ?? series }}</dd></div>
              <div class="space-y-1"><dt class="text-xs text-muted-foreground">获取日期</dt><dd class="font-medium tabular-nums">{{ version?.acquiredOn ?? acquiredOn }}</dd></div>
              <div class="space-y-1"><dt class="text-xs text-muted-foreground">名单来源</dt><dd class="font-medium">{{ selectedChannel }}</dd></div>
              <div class="space-y-1"><dt class="text-xs text-muted-foreground">名单类型</dt><dd class="font-medium">{{ selectedType }}</dd></div>
            </dl>
            <div class="overflow-hidden rounded-md border">
              <div class="border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground">
                本次提交原件（{{ drafts.length }} 份 · 共 {{ drafts.reduce((sum, d) => sum + (d.imported?.rows.length ?? 0), 0) }} 家企业）
              </div>
              <ul class="divide-y text-sm">
                <li v-for="draft in drafts" :key="draft.file.id" class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div class="min-w-0 flex-1">
                    <p class="wrap-anywhere font-medium">{{ draft.label || draft.file.displayName }}</p>
                    <p v-if="draft.label" class="wrap-anywhere text-xs text-muted-foreground">{{ draft.file.displayName }}</p>
                  </div>
                  <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
                    实收 {{ draft.date || acquiredOn }} · {{ draft.imported?.rows.length }} 行
                  </span>
                </li>
              </ul>
            </div>
          </section>
        </div>
        <DialogFooter class="bg-surface-sunken/40 shrink-0 flex-row flex-wrap items-center justify-end gap-2 border-t px-5 py-3 sm:px-6">
          <FieldError v-if="error" ref="errorSummary" tabindex="-1" class="w-full">{{ error }}</FieldError>
          <Button v-if="step !== 'source'" type="button" variant="outline" :disabled="saving || readingRows" class="mr-auto"
            @click="showStep(step === 'confirm' ? 'rows' : 'source')">上一步</Button>
          <span v-else role="status" class="mr-auto text-xs tabular-nums" :class="drafts.length ? 'font-medium text-foreground' : 'text-muted-foreground'">
            {{ drafts.length ? `已选 ${drafts.length} 份原件` : '请先选择至少 1 份原件' }}
          </span>
          <Button type="submit" :disabled="saving || readingRows || (step === 'source' && !drafts.length)">
            {{ saving ? '正在保存…' : step === 'source' ? '下一步：预览名单' : step === 'rows' ? '下一步：确认保存' : '保存名单' }}
          </Button>
        </DialogFooter>
      </form>
  </ModalDialog>
</template>
