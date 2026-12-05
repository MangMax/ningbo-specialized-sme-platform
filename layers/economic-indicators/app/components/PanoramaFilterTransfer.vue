<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import { Button } from '#core/app/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#core/app/components/ui/dropdown-menu'
import { FieldError, FieldLabel } from '#core/app/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { Textarea } from '#core/app/components/ui/textarea'
import { sortLabels } from '../../lib/panorama'
import type { PanoramaFilter } from '../../lib/panorama-filter'
import { readFilterTransfer, transferSchema, transferSizeLimit, type FilterTransfer } from '../../lib/panorama-filter-transfer'

const props = defineProps<{ year: number; basis: string; filter: PanoramaFilter; draft: PanoramaFilter
  appendToGroup: (data: FilterTransfer, mode: PanoramaFilter['mode'], target: PanoramaFilter) => void
}>()
const emit = defineEmits<{ restore: [transfer: FilterTransfer] }>()
const panel = ref<'import' | 'manual' | null>(null)
const appendMode = ref<PanoramaFilter['mode']>('all')
const target = shallowRef<PanoramaFilter | null>(null)
const destinations = computed(() => {
  const labels = sortLabels(props.year)
  const items: { group: PanoramaFilter; path: string; label: string }[] = []
  function visit(group: PanoramaFilter, path: string) {
    let label = '最外层'
    if (path) {
      const sample = group.rules.find(node => !('rules' in node))
      const hint = sample && !('rules' in sample) ? [labels[sample.field] ?? '算式', sample.value].join(' ').trim().slice(0, 24) : ''
      label = ['条件组 ' + path, hint].filter(Boolean).join(' · ')
    }
    items.push({ group, path: path || 'root', label })
    group.rules.forEach((node, index) => {
      if ('rules' in node) visit(node, path ? path + '.' + (index + 1) : String(index + 1))
    })
  }
  visit(props.draft, '')
  return items
})
const destination = computed({
  get: () => destinations.value.find(item => item.group === target.value)?.path ?? '',
  set: (path: string) => { target.value = destinations.value.find(item => item.path === path)?.group ?? null },
})
const groupImport = ref(false)
const content = ref('')
const message = ref('')
const error = ref('')
const picker = ref<HTMLInputElement>()
function showPanel(mode: 'import' | 'manual', text = '') {
  groupImport.value = false
  target.value = props.draft
  appendMode.value = 'all'
  panel.value = mode
  content.value = text
  message.value = ''
  error.value = ''
  nextTick(() => document.getElementById('condition-json')?.focus())
}
async function share(action: 'copy' | 'export', filter = props.filter) {
  error.value = ''
  message.value = ''
  const result = transferSchema.safeParse({ format: 'enterprise-panorama-filter', version: 1, year: props.year, basis: props.basis, filter })
  if (!result.success) {
    error.value = '请先补全要复制或导出的条件，并检查统计范围。'
    return
  }
  const text = JSON.stringify(result.data, null, 2)
  if (action === 'copy') {
    try {
      await navigator.clipboard.writeText(text)
      message.value = '条件已复制到剪贴板'
    } catch {
      showPanel('manual', text)
      await nextTick()
      document.querySelector<HTMLTextAreaElement>('#condition-json')?.select()
    }
    return
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = '企业综合查询条件-' + props.year + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function importToGroup(group: PanoramaFilter) {
  const text = panel.value === 'import' ? content.value : ''
  showPanel('import', text)
  target.value = group
  groupImport.value = true
}
defineExpose({ share, importToGroup })
async function loadFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  content.value = ''
  error.value = ''
  try {
    if (file.size > transferSizeLimit) throw new Error('条件文件过大。')
    content.value = await file.text()
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '文件读取失败，请重新选择。' }
}
function restore(mode: 'append' | 'replace') {
  try {
    const data = readFilterTransfer(content.value)
    if (mode === 'append') {
      if (!target.value || !destination.value) throw new Error('所选条件组已移除，请重新选择。')
      props.appendToGroup(data, appendMode.value, target.value)
    } else emit('restore', data)
    panel.value = null
    error.value = ''
    message.value = '已导入草稿，点击「应用筛选」生效。'
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '条件导入失败。' }
}
</script>
<template>
  <div class="min-w-0 space-y-2">
    <DropdownMenu>
      <DropdownMenuTrigger as-child><Button type="button" variant="outline" size="sm">导入与导出</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem @select="showPanel('import')">导入条件</DropdownMenuItem>
        <DropdownMenuItem :disabled="!filter.rules.length" @select="share('copy')">复制全部条件</DropdownMenuItem>
        <DropdownMenuItem :disabled="!filter.rules.length" @select="share('export')">导出全部条件</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <Transition name="condition-fold" @before-leave="el => el.setAttribute('inert', '')">
      <div v-if="panel" class="condition-fold"><div class="condition-fold-body"><div class="space-y-2 rounded-md border p-3">
      <FieldLabel for="condition-json">{{ panel === 'import' ? '粘贴条件 JSON 或选择文件' : '请手动复制以下条件' }}</FieldLabel>
      <Textarea id="condition-json" v-model="content" :readonly="panel === 'manual'" rows="4" class="font-mono" />
      <div v-if="panel === 'import' && (destinations.length > 1 || !destination)" class="flex min-w-0 flex-wrap items-center gap-2">
        <FieldLabel for="condition-destination">追加到</FieldLabel>
        <Select v-model="destination">
          <SelectTrigger id="condition-destination" class="max-w-full"><SelectValue placeholder="请选择条件组" /></SelectTrigger>
          <SelectContent>
            <SelectItem v-for="item in destinations" :key="item.path" :value="item.path">{{ item.label }}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div v-if="panel === 'import' && filter.rules.length" class="flex flex-wrap items-center gap-2">
        <FieldLabel for="condition-append-mode">追加方式</FieldLabel>
        <Select v-model="appendMode">
          <SelectTrigger id="condition-append-mode"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">且 · 同时满足两组条件</SelectItem>
            <SelectItem value="any">或 · 满足任一组条件</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <template v-if="panel === 'import'">
          <input ref="picker" hidden type="file" accept=".json,application/json" @change="loadFile" />
          <Button type="button" variant="outline" size="sm" @click="picker?.click()">选择文件</Button>
          <Button type="button" size="sm" @click="restore('append')">{{ filter.rules.length ? '追加到现有条件' : '导入到草稿' }}</Button>
          <Button v-if="filter.rules.length && !groupImport" type="button" size="sm" variant="outline" @click="restore('replace')">替换草稿及统计范围</Button>
        </template>
        <Button type="button" size="sm" variant="ghost" @click="panel = null; error = ''">关闭</Button>
      </div>
    </div>
      </div></div>
    </Transition>
    <FieldError v-if="error" class="condition-appear" role="alert">{{ error }}</FieldError>
    <p v-if="message" role="status" class="condition-appear text-table text-muted-foreground">{{ message }}</p>
  </div>
</template>
