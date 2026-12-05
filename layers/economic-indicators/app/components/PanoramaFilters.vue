<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, toRaw } from 'vue'
import { ChevronDown, Settings2, SlidersHorizontal } from '@lucide/vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '#core/app/components/ui/collapsible'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '#core/app/components/ui/dropdown-menu'
import { Field, FieldError, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { cancelConditionLanding, captureUndoLayout, conditionRow, settleConditionRows } from '../composables/panoramaConditionLanding'
import { provideConditionMove } from '../composables/panoramaConditionMove'
import PanoramaConditionGroup from './PanoramaConditionGroup.vue'
import PanoramaFilterTransfer from './PanoramaFilterTransfer.vue'
import { joinFilterGroups, checkTransferLimits, type FilterTransfer } from '../../lib/panorama-filter-transfer'
import PanoramaExpressionEditor from './PanoramaExpressionEditor.vue'
import { annualSortEntries, sortLabels, type PanoramaConditions } from '../../lib/panorama'
import { joinPanoramaExpression, splitPanoramaExpression } from '../../lib/panorama-calculation'
import { filterDepthLimit, filterRuleLimit, operators, ruleCount, validRule, type PanoramaFilter, type PanoramaFilterNode, type PanoramaRule } from '../../lib/panorama-filter'

const props = defineProps<{ conditions: PanoramaConditions }>()
const emit = defineEmits<{ apply: [conditions: PanoramaConditions] }>()
const open = ref(false)
const scopeOpen = ref(false)
const draft = ref<PanoramaFilter>({ mode: 'all', rules: [] })
const year = ref(props.conditions.year)
const basis = ref(props.conditions.basis)
const validate = ref(false)
const undo = shallowRef<(() => void) | null>(null)
const feedback = ref('')
function reveal(node: PanoramaFilterNode) {
  nextTick(() => {
    const path = pathFor(draft.value, node)
    if (!path) return
    const control = document.getElementById(('rules' in node ? 'mode-' : 'field-') + path)
    control?.focus({ preventScroll: true })
    control?.scrollIntoView?.({ block: 'nearest' })
    const row = control?.closest<HTMLElement>('[data-drop-row]')
    if (row?.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      row.animate([{ backgroundColor: 'var(--accent)' }, { backgroundColor: 'transparent' }], { duration: 300, easing: 'cubic-bezier(.215,.61,.355,1)' })
    }
  })
}
const move = provideConditionMove(draft, (fn, node, nodes) => {
  feedback.value = `已移动 ${nodes.length} 项`
  undo.value = () => {
    const body = document.getElementById('panorama-conditions')?.closest<HTMLElement>('.panorama-filter-scroll')
    const positions = body && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? nodes.flatMap(item => {
          const id = String(move.nodeKey(item))
          const row = conditionRow(body, id)
          return row ? [{ id, rect: row.getBoundingClientRect() }] : []
        })
      : []
    const layout = body && positions.length ? captureUndoLayout(body, positions.map(entry => entry.id)) : undefined
    if (body) cancelConditionLanding(body)
    fn()
    reveal(node)
    if (body) settleConditionRows(body, positions, layout)
  }
  reveal(node)
})
const editing = shallowRef<{ group: PanoramaFilter; index: number; source: string; trigger: HTMLElement | null } | null>(null)
// Keep the original representation of previously entered boolean expressions. This
// preserves query limits and exact text when just reopening an existing filter.
const originals = new WeakMap<PanoramaFilter, { rule: PanoramaRule; expanded: string }>()
function editable(node: PanoramaFilterNode): PanoramaFilterNode {
  if ('rules' in node) return { mode: node.mode, rules: node.rules.map(editable) }
  if (node.field !== 'expression') return { ...node }
  const expanded = splitPanoramaExpression(node.value)
  if ('rules' in expanded) {
    originals.set(expanded, { rule: { ...node }, expanded: JSON.stringify(expanded) })
    return expanded
  }
  return { ...node }
}
function pureExpression(node: PanoramaFilterNode): boolean {
  return 'rules' in node ? node.rules.length > 0 && node.rules.every(pureExpression) : node.field === 'expression'
}
function serialize(node: PanoramaFilterNode): PanoramaFilterNode {
  if (!('rules' in node)) return { ...node }
  const old = originals.get(toRaw(node))
  if (old && JSON.stringify(node) === old.expanded) return old.rule
  if (old && pureExpression(node)) return { field: 'expression', op: 'eq', value: joinPanoramaExpression(node) }
  return { mode: node.mode, rules: node.rules.map(serialize) }
}
function output(): PanoramaFilter {
  return { mode: draft.value.mode, rules: draft.value.rules.map(serialize) }
}
const transfer = ref<InstanceType<typeof PanoramaFilterTransfer>>()
function duplicate(group: PanoramaFilter, index: number) {
  const node = group.rules[index]
  if (!node || count.value + ruleCount(serialize(node)) > filterRuleLimit) return
  group.rules.splice(index + 1, 0, editable(serialize(node)))
  feedback.value = '已创建副本'
  const copy = group.rules[index + 1]!
  reveal(copy)
  undo.value = () => { group.rules.splice(index + 1, 1); reveal(node) }
}
function shareNode(action: 'copy' | 'export', node: PanoramaFilterNode) {
  const copy = serialize(node)
  transfer.value?.share(action, 'rules' in copy ? copy : { mode: 'all', rules: [copy] })
}
function shareSelection(action: 'copy' | 'export') {
  function project(group: PanoramaFilter): PanoramaFilter {
    const rules: PanoramaFilterNode[] = []
    for (const node of group.rules) {
      if (move.selected.value.has(node)) rules.push(serialize(node))
      else if ('rules' in node) {
        const branch = project(node)
        if (branch.rules.length) rules.push(branch)
      }
    }
    return { mode: group.mode, rules }
  }
  transfer.value?.share(action, project(draft.value))
}
const batchError = ref('')
function changeSelection(action: 'duplicate' | 'delete' | 'group') {
  const items = move.ordered.value
  if (!items.length || (action === 'group' && items.length < 2)) return
  let anchor: PanoramaFilterNode | undefined
  let combined: PanoramaFilter | undefined
  if (action === 'group') {
    const paths = items.map(({ group, node }) => {
      const path = pathFor(draft.value, group)!
      return [...path.split('-').slice(1).map(Number), group.rules.indexOf(node)]
    })
    let parent = draft.value
    for (const [depth, index] of paths[0]!.entries()) {
      const child = parent.rules[index]!
      if (!paths.every(path => path[depth] === index)) {
        anchor = child
        break
      }
      if ('rules' in child) parent = child
    }
    combined = { mode: parent.mode, rules: items.map(item => item.node) }
  }
  const snapshots = new Map<PanoramaFilter, PanoramaFilterNode[]>()
  function editGroup(group: PanoramaFilter) {
    const rules: PanoramaFilterNode[] = []
    for (const node of group.rules) {
      if (node === anchor && combined) rules.push(combined)
      if (move.selected.value.has(node)) {
        if (action === 'duplicate') rules.push(node, editable(serialize(node)))
      } else {
        if ('rules' in node) {
          editGroup(node)
          if (!node.rules.length && snapshots.has(node)) continue
        }
        rules.push(node)
      }
    }
    if (rules.length !== group.rules.length || rules.some((node, i) => node !== group.rules[i])) {
      snapshots.set(group, group.rules.slice())
      group.rules.splice(0, group.rules.length, ...rules)
    }
  }
  function revert() {
    for (const [group, rules] of snapshots) group.rules.splice(0, group.rules.length, ...rules)
  }
  batchError.value = ''
  editGroup(draft.value)
  if (action !== 'delete') {
    try { checkTransferLimits(output()) }
    catch (error) {
      revert()
      batchError.value = error instanceof Error ? error.message : '无法完成批量操作。'
      return
    }
  }
  feedback.value = action === 'group' ? '已组成条件组' : action === 'delete' ? `已删除 ${items.length} 项` : '已创建副本'
  undo.value = () => { revert(); reveal(items[0]!.node) }
  move.endSelection()
  if (combined) reveal(combined)
}
function appendToGroup(data: FilterTransfer, mode: PanoramaFilter['mode'], target: PanoramaFilter) {
  const targetPath = pathFor(draft.value, target)
  if (!targetPath) throw new Error('所选条件组已移除，请重新选择。')
  // Only open the ancestors on this path. Other legacy expressions retain their original encoding.
  function merge(group: PanoramaFilter, path: string): PanoramaFilter {
    if (group === target) {
      const current = { mode: group.mode, rules: group.rules.map(serialize) }
      return joinFilterGroups(current, data.filter, mode)
    }
    return { mode: group.mode, rules: group.rules.map((node, index) => {
      const childPath = path + '-' + index
      if ('rules' in node && (targetPath === childPath || targetPath?.startsWith(childPath + '-'))) return merge(node, childPath)
      return serialize(node)
    }) }
  }
  if (draft.value.rules.length && (data.year !== Number(year.value) || data.basis !== basis.value.trim())) {
    throw new Error(`导入条件使用 ${data.year} 年 · ${data.basis}。请统一统计范围后追加，或选择替换草稿及统计范围。`)
  }
  const filter = merge(draft.value, 'root')
  checkTransferLimits(filter)
  restore({ ...data, filter })
}
function restore(data: FilterTransfer) {
  feedback.value = '已导入条件'
  move.endSelection()
  const previous = { draft: draft.value, year: year.value, basis: basis.value }
  draft.value = { mode: data.filter.mode, rules: data.filter.rules.map(editable) }
  year.value = data.year
  basis.value = data.basis
  validate.value = false
  undo.value = () => {
    draft.value = previous.draft
    year.value = previous.year
    basis.value = previous.basis
  }
}
const count = computed(() => ruleCount(output()))
const scopeChanged = computed(() => Number(year.value) !== props.conditions.year || basis.value.trim() !== props.conditions.basis)
const yearInvalid = computed(() => {
  const value = Number(year.value)
  return !Number.isInteger(value) || value < 1000 || value > 9999
})
const basisInvalid = computed(() => !basis.value.trim())

function edit(index?: number) {
  feedback.value = ''
  batchError.value = ''
  move.endSelection()
  year.value = props.conditions.year
  basis.value = props.conditions.basis
  draft.value = { mode: props.conditions.filter?.mode ?? 'all', rules: props.conditions.filter?.rules.map(editable) ?? [] }
  editing.value = null
  undo.value = null
  validate.value = false
  scopeOpen.value = false
  open.value = true
  if (index !== undefined) nextTick(() => focusPath('root-' + index))
}
function focusPath(path: string) {
  const target = document.getElementById('field-' + path) ?? document.getElementById('mode-' + path)
  target?.focus()
}
function locate(group: PanoramaFilter, field: string, path = 'root'): string | undefined {
  for (const [i, item] of group.rules.entries()) {
    const childPath = path + '-' + i
    if ('rules' in item) {
      const found = locate(item, field, childPath)
      if (found) return found
    } else if (item.field === field) return childPath
  }
}
function editField(field: string) {
  edit()
  let path = locate(draft.value, field)
  if (!path && count.value < filterRuleLimit) {
    path = 'root-' + draft.value.rules.length
    draft.value.rules.push({ field, op: operators(field)[0]!, value: '' })
  }
  if (path) nextTick(() => focusPath(path))
}
defineExpose({ edit, editField })
function openFormula(group: PanoramaFilter, index: number, trigger: HTMLElement | null) {
  const row = group.rules[index]
  let source = ''
  if (row && !('rules' in row)) {
    if (row.field === 'expression') source = row.value
    else if (annualSortEntries.some(e => e.key === row.field)) {
      const symbols: Record<string, string> = { eq: '=', gte: '>=', lte: '<=', gt: '>', lt: '<' }
      source = '[' + sortLabels(year.value)[row.field] + '] ' + (symbols[row.op] ?? '>') + ' ' + (/^-?\d+(\.\d+)?$/.test(row.value) ? row.value : '0')
    }
  }
  editing.value = { group, index, source, trigger }
}
function finishFormula(value: string) {
  const current = editing.value
  if (!current) return
  const rule: PanoramaRule = { field: 'expression', op: 'eq', value }
  if (current.index >= 0) current.group.rules.splice(current.index, 1, rule)
  else {
    current.index = current.group.rules.length
    current.group.rules.push(rule)
  }
  undo.value = null
}
function closeFormula() {
  const current = editing.value
  editing.value = null
  nextTick(() => {
    const groupPath = current && pathFor(draft.value, current.group)
    const path = groupPath && current && current.index >= 0 ? groupPath + '-' + current.index : undefined
    if (path) focusPath(path)
    else current?.trigger?.focus()
  })
}
function pathFor(group: PanoramaFilterNode, target: PanoramaFilterNode, path = 'root'): string | undefined {
  if (toRaw(group) === toRaw(target)) return path
  if (!('rules' in group)) return
  for (const [i, row] of group.rules.entries()) {
    const found = pathFor(row, target, path + '-' + i)
    if (found) return found
  }
}
function closeDialog(value: boolean) {
  if (!value && move.source.value) {
    const node = move.source.value.node
    move.cancel()
    reveal(node)
    return
  }
  if (!value && !editing.value && move.multiple.value) {
    move.endSelection()
    nextTick(() => document.querySelector<HTMLElement>('[data-multiselect-trigger]')?.focus())
    return
  }
  const localCancel = !value && !editing.value && document.querySelector<HTMLElement>('#panorama-conditions [data-cancel-group-selection]')
  if (localCancel) { localCancel.click(); return }
  if (!value && editing.value) closeFormula()
  else open.value = value
}
function undoLast() {
  if (!undo.value) return
  undo.value()
  undo.value = null
  feedback.value = '已撤销'
  nextTick(() => {
    if (document.activeElement === document.body) focusPath('root')
  })
}
function editorKeys(event: KeyboardEvent) {
  const element = event.target as HTMLElement
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z'
    && undo.value && !element.closest('input, textarea, [contenteditable="true"]')) {
    event.preventDefault()
    undoLast()
    return
  }
  if (!move.choosing.value || !['ArrowDown', 'ArrowUp'].includes(event.key)
    || !element.closest('[data-condition-slot], [data-condition-grip]')) return
  const slots = [...document.querySelectorAll<HTMLElement>('#panorama-conditions [data-condition-slot]')]
  if (!slots.length) return
  event.preventDefault()
  const index = slots.indexOf(element)
  const step = event.key === 'ArrowDown' ? 1 : -1
  const first = step > 0 ? 0 : slots.length - 1
  slots[index < 0 ? first : (index + step + slots.length) % slots.length]?.focus()
}
function validNode(node: PanoramaFilterNode, depth: number): boolean {
  if (!('rules' in node)) return validRule(node)
  return depth <= filterDepthLimit && (depth === 1 || node.rules.length > 0) && node.rules.every(child => validNode(child, depth + 1))
}
const validationError = computed(() => {
  if (!validate.value) return ''
  if (yearInvalid.value || basisInvalid.value) return '请填写有效的基准年和指标优先口径。'
  const filter = output()
  if (!validNode(filter, 1)) return '请检查标记的条件或组合层级。'
  if (ruleCount(filter) > filterRuleLimit) return '最多可添加 ' + filterRuleLimit + ' 个条件。'
  if (JSON.stringify(filter).length > 16000) return '组合筛选过长，请减少条件或缩短比较值。'
  return ''
})
async function apply() {
  validate.value = true
  const filter = output()
  if (validationError.value) {
    if (yearInvalid.value || basisInvalid.value) {
      scopeOpen.value = true
      await nextTick()
      document.getElementById(yearInvalid.value ? 'panorama-year' : 'panorama-basis')?.focus()
      return
    }
    await nextTick()
    const invalid = document.querySelector<HTMLElement>('#panorama-conditions [data-invalid="true"]')
    invalid?.querySelector<HTMLElement>('input,button')?.focus()
    return
  }
  emit('apply', { ...props.conditions, year: Number(year.value), basis: basis.value.trim(), filter: filter.rules.length ? filter : undefined })
  open.value = false
}
</script>
<template>
  <Button size="sm" variant="outline" @click="edit()"><SlidersHorizontal aria-hidden="true" />筛选</Button>
  <ModalDialog :open="open" :title="editing ? '编辑算式' : '筛选条件'" size="xl" body-class="panorama-filter-scroll" @update:open="closeDialog">
    <PanoramaExpressionEditor
      v-if="editing"
      id="panorama-formula" footer-target="#panorama-formula-actions"
      :model-value="editing.source"
      :year
      @update:model-value="finishFormula"
      @done="closeFormula"
      @cancel="closeFormula"
    />
    <form v-show="!editing" id="panorama-conditions" class="condition-appear space-y-4" @keydown="editorKeys" @submit.prevent="apply">
      <PanoramaConditionGroup
        :group="draft"
        :year
        path="root"
        :depth="1"
        :count
        :validate
        @duplicate="duplicate"
        @share="shareNode"
        @import-group="group => transfer?.importToGroup(group)"
        @formula="openFormula"
        @removed="fn => { feedback = '已调整条件'; undo = fn }"
        @changed="undo = null; feedback = ''"
      >
        <template #batch-actions>
          <Button type="button" size="sm" variant="outline" :disabled="move.ordered.value.length < 2" @click="changeSelection('group')">组成条件组</Button>
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button type="button" size="sm" variant="outline" :disabled="!move.ordered.value.length" @click="batchError = ''">批量操作</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem @select="changeSelection('duplicate')">创建副本</DropdownMenuItem>
              <DropdownMenuItem @select="shareSelection('copy')">复制到剪贴板</DropdownMenuItem>
              <DropdownMenuItem @select="shareSelection('export')">导出为文件</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" @select="changeSelection('delete')">删除所选项</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <FieldError v-if="batchError" role="alert">{{ batchError }}</FieldError>
        </template>
      </PanoramaConditionGroup>

      <FieldError v-if="validationError" role="alert">{{ validationError }}</FieldError>

      <PanoramaFilterTransfer ref="transfer" :year="Number(year)" :basis :filter="output()" :draft :append-to-group="appendToGroup" @restore="restore" />

      <Collapsible v-model:open="scopeOpen" class="rounded-lg border border-border-secondary bg-surface-sunken/50">
        <CollapsibleTrigger as-child>
          <Button
            type="button"
            variant="ghost"
            class="h-auto min-h-9 w-full justify-between gap-2 rounded-lg px-3 py-2 text-left font-normal hover:bg-accent/60"
            aria-label="统计范围设置"
          >
            <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
              <span class="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
                <Settings2 class="size-3.5 shrink-0" aria-hidden="true" />
                统计范围
              </span>
              <span class="text-foreground tabular-nums">{{ year }} 基准年 · {{ basis.trim() || '未填写口径' }}</span>
              <Badge v-if="scopeChanged" variant="info">已调整</Badge>
            </span>
            <span class="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
              <span>{{ scopeOpen ? '收起' : '修改' }}</span>
              <ChevronDown
                class="size-3.5 transition-transform duration-150 ease-snap motion-reduce:transition-none"
                :class="scopeOpen && 'rotate-180'"
                aria-hidden="true"
              />
            </span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent class="condition-scope border-t border-border-secondary px-3 py-3">
          <FieldGroup class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel for="panorama-year">基准年</FieldLabel>
              <Input
                id="panorama-year"
                v-model.number="year"
                type="number"
                min="1000"
                max="9999"
                required
                class="bg-background tabular-nums"
              />
            </Field>
            <Field>
              <FieldLabel for="panorama-basis">指标优先口径</FieldLabel>
              <Input
                id="panorama-basis"
                v-model="basis"
                required
                pattern=".*\S.*"
                maxlength="500"
                class="bg-background"
              />
            </Field>
          </FieldGroup>
        </CollapsibleContent>
      </Collapsible>
    </form>
    <template #footer>
      <div v-if="editing" id="panorama-formula-actions" class="w-full" />
      <div v-else class="flex w-full items-center justify-end gap-2" @keydown="editorKeys">
        <span :key="feedback + Boolean(move.source.value)" class="condition-appear min-w-0 truncate text-xs text-muted-foreground" :class="!undo && 'mr-auto'" role="status">{{ move.source.value ? '正在移动 ' + move.source.value.items.length + ' 项' : feedback }}</span>
        <Button v-if="undo" type="button" variant="ghost" class="mr-auto" :title="feedback" @click="undoLast">撤销</Button>
        <Button type="button" variant="outline" @click="open = false">取消</Button>
        <Button type="submit" form="panorama-conditions">应用筛选</Button>
      </div>
    </template>
  </ModalDialog>
</template>

<style>
@media (prefers-reduced-motion: no-preference) {
  .panorama-filter-scroll .condition-fold { display: grid; grid-template-rows: 1fr; }
  .panorama-filter-scroll .condition-fold-body { min-height: 0; }
  .panorama-filter-scroll .condition-fold-enter-active,
  .panorama-filter-scroll .condition-fold-leave-active {
    overflow: clip;
    transition: grid-template-rows 200ms var(--motion-ease-out), opacity 200ms var(--motion-ease-out);
  }
  .panorama-filter-scroll .condition-fold-enter-from,
  .panorama-filter-scroll .condition-fold-leave-to { grid-template-rows: 0fr; opacity: 0; }
  .panorama-filter-scroll .condition-fold-enter-active > *,
  .panorama-filter-scroll .condition-fold-leave-active > * { overflow: hidden; }
  /* Measure the settled layout once; the released rows animate across it. */
  .panorama-filter-scroll[data-landing] .condition-insertion-space { transition: none; }
  .panorama-filter-scroll[data-landing] .condition-fold-enter-active {
    grid-template-rows: 1fr; opacity: 1; overflow: visible; transition: none;
  }
  .panorama-filter-scroll[data-landing] .condition-fold-enter-active > * { overflow: visible; }
  .panorama-filter-scroll[data-landing] .condition-fold-leave-active { display: none; }
  .panorama-filter-scroll .condition-appear,
  .panorama-filter-scroll ~ footer .condition-appear,
  #panorama-formula { animation: panorama-appear 200ms var(--motion-ease-out); }
  .condition-scope[data-state="open"] { animation: panorama-expand 200ms var(--motion-ease-out); overflow: hidden; }
  .condition-scope[data-state="closed"] { animation: panorama-collapse 200ms var(--motion-ease-out); overflow: hidden; }
  @keyframes panorama-expand { from { height: 0; opacity: 0; } to { height: var(--reka-collapsible-content-height); opacity: 1; } }
  @keyframes panorama-collapse { from { height: var(--reka-collapsible-content-height); opacity: 1; } to { height: 0; opacity: 0; } }
  @keyframes panorama-appear { from { opacity: 0; } to { opacity: 1; } }
}
</style>
