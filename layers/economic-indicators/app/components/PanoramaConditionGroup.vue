<script setup lang="ts">
import { computed, inject, nextTick, ref } from 'vue'
import { Calculator, ChevronDown, FolderPlus, Layers, MoreHorizontal, Pencil, Plus } from '@lucide/vue'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Checkbox } from '#core/app/components/ui/checkbox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '#core/app/components/ui/dropdown-menu'
import { FieldError } from '#core/app/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import { displayPanoramaExpression } from '../../lib/panorama-calculation'
import { filterDepthLimit, filterRuleLimit, ruleCount, validRule, type PanoramaFilter, type PanoramaFilterNode } from '../../lib/panorama-filter'
import PanoramaConditionGrip from './PanoramaConditionGrip.vue'
import { conditionMoveKey } from '../composables/panoramaConditionMove'
import PanoramaFieldCondition from './PanoramaFieldCondition.vue'

const props = defineProps<{ group: PanoramaFilter; coveredBySelection?: boolean; year: number; path: string; depth: number; count: number; validate: boolean }>()
const emit = defineEmits<{ importGroup: [group: PanoramaFilter]; duplicate: [group: PanoramaFilter, index: number]; share: [action: 'copy' | 'export', node: PanoramaFilterNode]; formula: [group: PanoramaFilter, index: number, trigger: HTMLElement | null]; removed: [undo: () => void]; changed: []; empty: [] }>()

const move = inject(conditionMoveKey)!
function dropEdge(index: number) {
  const point = move.hover.value
  if (point?.path !== props.path) return
  if (point.index === index) return 'before'
  if ((point.index === undefined || point.index === props.group.rules.length) && index === props.group.rules.length - 1) return 'after'
}

let pendingImport: PanoramaFilter | undefined
function finishMenuClose(event: Event) {
  if (!pendingImport) return
  event.preventDefault()
  emit('importGroup', pendingImport)
  pendingImport = undefined
}

const selecting = ref(false)
const selected = ref<number[]>([])
const covered = computed(() => props.coveredBySelection || move.selected.value.has(props.group))
function checked(item: PanoramaFilterNode) {
  return move.multiple.value ? move.selected.value.has(item) : selected.value.includes(key(item))
}
function showGrip(item: PanoramaFilterNode) {
  return !selecting.value && (!move.multiple.value || (!covered.value && checked(item)))
}
const moreTrigger = ref<InstanceType<typeof Button>>()
const key = move.nodeKey

const room = computed(() => props.count < filterRuleLimit)
const canGroupExisting = computed(() => props.group.rules.length >= 2 && props.depth < filterDepthLimit)
const hasNestedMore = computed(() => room.value || canGroupExisting.value)
const connectorLabel = computed(() => props.group.mode === 'all' ? '且' : '或')

const groupContainerClass = computed(() => {
  if (props.depth === 1) return 'min-w-0 rounded-lg border border-border-secondary bg-card'
  const surface = props.depth % 2 === 0 ? 'bg-surface-sunken/75' : 'bg-card'
  const accent = props.group.mode === 'all' ? 'border-l-2 border-l-primary/60' : 'border-l-2 border-l-foreground/35'
  const padding = props.depth > 3 ? 'pl-0 pr-0' : 'px-2 sm:px-3'
  return `min-w-0 space-y-2 py-2 rounded-sm ${padding} ${surface} ${accent}`
})

function add(group = false) {
  const index = props.group.rules.length
  const rule = { field: 'name', op: 'contains', value: '' } as const
  props.group.rules.push(group ? { mode: 'all', rules: [rule] } : rule)
  emit('changed')
  nextTick(() => {
    const id = group ? `mode-${props.path}-${index}` : `field-${props.path}-${index}`
    document.getElementById(id)?.focus()
  })
}

function remove(index: number, dissolve: boolean) {
  const original = props.group.rules[index]!
  const children = dissolve && 'rules' in original ? original.rules : []
  if (props.depth > 1 && props.group.rules.length === 1 && !children.length) {
    emit('empty')
    return
  }
  props.group.rules.splice(index, 1, ...children)
  emit('removed', () => props.group.rules.splice(index, children.length, original))
}

function finishSelection() {
  const before = props.group.rules.slice()
  const items = before.filter(item => selected.value.includes(key(item)))
  if (items.length < 2) return
  const children: PanoramaFilterNode[] = []
  for (const item of before) {
    if (item === items[0]) children.push({ mode: 'all', rules: items })
    if (!items.includes(item)) children.push(item)
  }
  props.group.rules.splice(0, before.length, ...children)
  clearSelection()
  emit('removed', () => {
    props.group.rules.splice(0, props.group.rules.length, ...before)
    nextTick(() => document.getElementById('mode-' + props.path)?.focus())
  })
  nextTick(() => document.getElementById('mode-' + props.path + '-' + children.findIndex(child => !before.includes(child)))?.focus())
}

// A departing row may briefly share a path with the row taking its place.
function leaveRow(row: Element) {
  row.setAttribute('inert', '')
  for (const control of row.querySelectorAll('[id]')) control.removeAttribute('id')
}

function focusGroup() { document.getElementById('mode-' + props.path)?.focus() }

function clearSelection() {
  selected.value = []
  selecting.value = false
}

function check(item: PanoramaFilterNode, value: boolean | 'indeterminate') {
  if (move.multiple.value) { move.check(item, value === true); return }
  selected.value = value === true ? [...selected.value, key(item)] : selected.value.filter(id => id !== key(item))
}

function openFormula(index: number, trigger?: HTMLElement | null) {
  emit('formula', props.group, index, trigger ?? null)
}

function openNestedFormula() {
  const triggerEl = moreTrigger.value?.$el instanceof HTMLElement ? moreTrigger.value.$el : null
  openFormula(-1, triggerEl)
}
</script>

<template>
  <fieldset
    :data-condition-group="path"
    :class="groupContainerClass"
    :aria-labelledby="'mode-' + path"
    :data-invalid="validate && depth > 1 && !group.rules.length || undefined"
  >
    <div
      v-if="depth === 1"
      class="flex flex-wrap items-center justify-between gap-2 rounded-t-lg border-b border-border-secondary bg-surface-sunken/50 px-3 py-2"
    >
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-table font-semibold text-foreground">满足</span>
        <Select v-model="group.mode">
          <SelectTrigger :id="'mode-' + path" aria-label="组内匹配方式" class="bg-background font-medium">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部条件（且）</SelectItem>
            <SelectItem value="any">任一条件（或）</SelectItem>
          </SelectContent>
        </Select>
        <span v-if="count > 0" class="text-xs text-muted-foreground tabular-nums">
          {{ count >= filterRuleLimit ? `已达上限 ${filterRuleLimit} 条` : `共 ${count} 条` }}
        </span>
      </div>


      <Button v-if="group.rules.length && !selecting && !move.multiple.value" class="condition-appear" type="button" variant="outline" size="sm" data-multiselect-trigger @click="move.multiple.value = true">多选</Button>
      <div v-if="move.multiple.value" class="condition-appear flex flex-wrap items-center gap-2 max-sm:w-full max-sm:gap-1 max-sm:[&_button]:px-2">
        <span class="text-xs font-medium text-primary tabular-nums" role="status">已选 {{ move.ordered.value.length }} 项</span>
        <slot name="batch-actions" />
        <Button type="button" variant="ghost" size="sm" @click="move.endSelection()">取消多选</Button>
      </div>
    </div>

    <div v-else class="flex flex-wrap items-center gap-2 rounded-sm pr-9" :class="!group.rules.length && move.hover.value?.path === path && 'bg-info-bg ring-1 ring-info-border'">
      <slot name="group-grip" />
      <span class="text-xs font-medium text-muted-foreground">
        {{ depth > 3 ? `第 ${depth} 层条件组 · 满足` : '条件组 · 满足' }}
      </span>
      <Select v-model="group.mode">
        <SelectTrigger :id="'mode-' + path" size="sm" aria-label="组内匹配方式" class="bg-background font-medium">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">全部条件（且）</SelectItem>
          <SelectItem value="any">任一条件（或）</SelectItem>
        </SelectContent>
      </Select>
    </div>

    <Button v-if="move.choosing.value && move.canDrop(path)" type="button" size="sm" variant="outline" data-condition-slot class="condition-appear" @click="move.drop({ path })">移入此组</Button>
    <div
      v-if="selecting"
      class="condition-appear flex flex-wrap items-center justify-between gap-2 rounded-md border border-info-border bg-info-bg px-3 py-2"
      role="status"
    >
      <span class="text-xs font-medium text-info tabular-nums">
        已选 {{ selected.length }} 项（勾选至少 2 项以组成条件组）
      </span>
      <div class="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="bg-background"
          :disabled="selected.length < 2"
          @click="finishSelection"
        >
          组成条件组
        </Button>
        <Button type="button" variant="ghost" size="sm" data-cancel-group-selection @click="clearSelection(); $nextTick(() => focusGroup())">取消选择</Button>
      </div>
    </div>

    <div
      v-if="depth === 1 && !group.rules.length"
      class="space-y-3 rounded-lg border border-dashed border-border bg-surface-sunken/40 px-4 py-6 text-center"
    >
      <p class="text-table text-muted-foreground">尚未添加筛选条件</p>
      <div class="flex flex-wrap items-center justify-center gap-1.5">
        <Button type="button" variant="outline" size="sm" :disabled="!room" @click="add()">
          <Plus aria-hidden="true" />添加条件
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          :disabled="!room"
          @click="openFormula(-1, $event.currentTarget as HTMLElement)"
        >
          <Calculator aria-hidden="true" />使用算式
        </Button>
        <Button type="button" variant="ghost" size="sm" :disabled="!room || depth >= filterDepthLimit" @click="add(true)">
          <FolderPlus aria-hidden="true" />条件组
        </Button>
      </div>
    </div>

    <TransitionGroup name="condition-fold" tag="div" class="space-y-0.5" :class="depth === 1 && group.rules.length && 'p-2'" @before-leave="leaveRow">
      <div v-for="(item, i) in group.rules" :key="key(item)" class="condition-fold">
        <div class="condition-fold-body">
        <div aria-hidden="true" class="condition-insertion-space" :data-drop-gap="i" :data-open="dropEdge(i) === 'before' || undefined" />
        <div v-if="i > 0 || (move.choosing.value && move.canDrop(path, i))" :data-drop-gap="i" class="condition-connector flex min-h-5 items-center gap-2 px-2">
          <span v-if="i > 0" class="text-xs text-muted-foreground">{{ connectorLabel }}</span>
          <Button v-if="move.choosing.value && move.canDrop(path, i)" type="button" size="xs" variant="ghost" data-condition-slot
            class="condition-appear h-6 flex-1 border border-dashed text-xs text-primary focus-visible:bg-accent"
            @click="move.drop({ path, index: i })">插入第 {{ i + 1 }} 项之前</Button>
          <div v-else class="h-px flex-1 bg-border-secondary" />
        </div>
        <div v-if="'rules' in item" class="condition-drop-row relative flex min-w-0 items-start gap-1.5 rounded-md p-1.5 sm:gap-2 sm:p-2" :data-drop-row="i" :data-drop-owner="path" :data-condition-id="key(item)" :data-picked="checked(item) || undefined" :data-lifted="move.source.value?.items.some(entry => entry.node === item) || undefined" :data-edge="dropEdge(i)">
          <Checkbox
            v-if="(selecting || move.multiple.value) && !covered"
            class="mt-3.5 shrink-0"
            :model-value="checked(item)"
            :aria-label="'选择第 ' + (i + 1) + ' 项'"
            @update:model-value="v => check(item, v)"
          />
          <div class="min-w-0 flex-1">
            <PanoramaConditionGroup
              :group="item"
              :covered-by-selection="covered"
              :year
              :path="path + '-' + i"
              :depth="depth + 1"
              :count
              :validate
              @formula="(g, j, el) => emit('formula', g, j, el)"
              @import-group="g => emit('importGroup', g)"
              @duplicate="(g, index) => emit('duplicate', g, index)"
              @share="(action, node) => emit('share', action, node)"
              @removed="fn => emit('removed', fn)"
              @changed="emit('changed')"
              @empty="remove(i, false)"
            >
              <template #group-grip>
                <PanoramaConditionGrip v-if="showGrip(item)" :group :node="item" :index="i" />
              </template>
            </PanoramaConditionGroup>
          </div>
          <DropdownMenu v-if="!selecting && !move.multiple.value">
            <DropdownMenuTrigger as-child>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                class="absolute top-2.5 right-2.5 text-muted-foreground hover:text-foreground"
                :aria-label="'第 ' + (i + 1) + ' 项操作'"
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" @close-auto-focus="finishMenuClose">
              <DropdownMenuItem :disabled="!room" @select="pendingImport = item">导入到此组</DropdownMenuItem>
              <DropdownMenuItem :disabled="count + ruleCount(item) > filterRuleLimit" @select="emit('duplicate', group, i)">创建副本</DropdownMenuItem>
              <DropdownMenuItem @select="emit('share', 'copy', item)">复制到剪贴板</DropdownMenuItem>
              <DropdownMenuItem @select="emit('share', 'export', item)">导出为文件</DropdownMenuItem>
              <DropdownMenuItem @select="remove(i, true)">解散此组</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" @select="remove(i, false)">删除条件组</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div
          v-else
          class="condition-drop-row relative flex min-w-0 items-start gap-1.5 rounded-md p-1.5 sm:gap-2 sm:p-2"
          :data-drop-row="i" :data-drop-owner="path" :data-condition-id="key(item)" :data-picked="checked(item) || undefined" :data-lifted="move.source.value?.items.some(entry => entry.node === item) || undefined" :data-edge="dropEdge(i)"
          :class="validate && !validRule(item) ? 'border border-destructive bg-destructive-bg/30' : ''"
        >
          <Checkbox
            v-if="(selecting || move.multiple.value) && !covered"
            class="mt-2.5 shrink-0"
            :model-value="checked(item)"
            :aria-label="'选择第 ' + (i + 1) + ' 项'"
            @update:model-value="v => check(item, v)"
          />
          <PanoramaConditionGrip v-if="showGrip(item) && move.enabled.value" :group :node="item" :index="i" />
          <span v-else-if="move.multiple.value && !covered && move.enabled.value" aria-hidden="true" class="w-8 shrink-0" />
          <div class="min-w-0 flex-1" :data-invalid="validate && !validRule(item) || undefined">
            <Button
              v-if="item.field === 'expression'"
              :id="'field-' + path + '-' + i"
              type="button"
              variant="ghost"
              class="h-auto min-h-9 w-full justify-start gap-2 px-1.5 py-1 text-left whitespace-normal hover:bg-accent/70"
              :aria-label="'编辑算式 ' + item.value"
              @click="openFormula(i, $event.currentTarget as HTMLElement)"
            >
              <Badge variant="info" class="mt-0.5 shrink-0 self-start">算式</Badge>
              <span class="min-w-0 flex-1 text-table font-medium leading-relaxed text-foreground tabular-nums wrap-anywhere">
                {{ displayPanoramaExpression(item.value) }}
              </span>
              <Pencil class="mt-1 size-3.5 shrink-0 self-start text-muted-foreground" aria-hidden="true" />
            </Button>
            <PanoramaFieldCondition
              v-else
              :rule="item"
              :year
              :id="'field-' + path + '-' + i"
              @change="rule => Object.assign(item, rule)"
            />
            <FieldError v-if="validate && !validRule(item)" class="mt-1.5">
              {{ item.op === 'between' ? '请填写有效的上下限，下限须小于等于上限。' : '请填写有效的比较值。' }}
            </FieldError>
          </div>
          <DropdownMenu v-if="!selecting && !move.multiple.value">
            <DropdownMenuTrigger as-child>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                class="mt-0.5 shrink-0 text-muted-foreground hover:text-foreground"
                :aria-label="'第 ' + (i + 1) + ' 项操作'"
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem :disabled="count + ruleCount(item) > filterRuleLimit" @select="emit('duplicate', group, i)">创建副本</DropdownMenuItem>
              <DropdownMenuItem @select="emit('share', 'copy', item)">复制到剪贴板</DropdownMenuItem>
              <DropdownMenuItem @select="emit('share', 'export', item)">导出为文件</DropdownMenuItem>
              <DropdownMenuItem
                v-if="item.field.includes('@') && !['empty', 'present', 'between'].includes(item.op)"
                @select="openFormula(i, $event.currentTarget as HTMLElement)"
              >
                使用算式
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" @select="remove(i, false)">删除条件</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div v-if="i === group.rules.length - 1" aria-hidden="true" class="condition-insertion-space"
          :data-drop-gap="group.rules.length" :data-open="dropEdge(i) === 'after' || undefined" />
        </div>
      </div>
    </TransitionGroup>
    <div v-if="!group.rules.length" aria-hidden="true" class="condition-insertion-space" :data-drop-gap="0"
      :data-open="move.hover.value?.path === path || undefined" />

    <FieldError v-if="validate && depth > 1 && !group.rules.length">请添加条件，或删除空组。</FieldError>

    <div v-if="!selecting && !move.multiple.value && (depth > 1 || group.rules.length > 0)" class="flex flex-wrap items-center gap-1" :class="depth === 1 && 'border-t border-border-secondary px-2 py-1.5'">
      <template v-if="depth === 1">
        <Button type="button" variant="outline" size="sm" :disabled="!room" @click="add()">
          <Plus aria-hidden="true" />添加条件
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          :disabled="!room"
          @click="openFormula(-1, $event.currentTarget as HTMLElement)"
        >
          <Calculator aria-hidden="true" />使用算式
        </Button>
        <Button type="button" variant="ghost" size="sm" :disabled="!room || depth >= filterDepthLimit" @click="add(true)">
          <FolderPlus aria-hidden="true" />条件组
        </Button>
      <Button
        v-if="canGroupExisting"
        type="button"
        size="sm"
        variant="ghost"
        class="text-muted-foreground hover:text-foreground"
        @click="selecting = true"
      >
        <Layers aria-hidden="true" />组合已有条件
      </Button>
      </template>

      <template v-else>
        <Button type="button" variant="ghost" size="sm" class="text-foreground" :disabled="!room" @click="add()">
          <Plus aria-hidden="true" />组内条件
        </Button>
        <DropdownMenu v-if="hasNestedMore">
          <DropdownMenuTrigger as-child>
            <Button
              ref="moreTrigger"
              type="button"
              variant="ghost"
              size="sm"
              class="text-muted-foreground hover:text-foreground"
              aria-label="组内更多操作"
            >
              更多<ChevronDown class="size-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" @close-auto-focus="finishMenuClose">
            <DropdownMenuItem :disabled="!room" @select="pendingImport = group">导入到此组</DropdownMenuItem>
            <DropdownMenuItem :disabled="!room" @select="openNestedFormula">
              <Calculator aria-hidden="true" />使用算式
            </DropdownMenuItem>
            <DropdownMenuItem v-if="depth < filterDepthLimit" :disabled="!room" @select="add(true)">
              <FolderPlus aria-hidden="true" />新增子条件组
            </DropdownMenuItem>
            <DropdownMenuItem v-if="canGroupExisting" @select="selecting = true">
              <Layers aria-hidden="true" />组合已有条件
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </template>
    </div>
  </fieldset>
</template>

<style scoped>
.condition-fold-body > :deep(.condition-origin-gap) { height: 0; }
.condition-fold-body:has(> .condition-origin-gap) > .condition-connector {
  height: 0;
  min-height: 0;
  overflow: hidden;
}
@media (prefers-reduced-motion: no-preference) {
  .condition-fold-body > :deep(.condition-origin-gap),
  .condition-fold-body:has(> .condition-origin-gap) > .condition-connector {
    animation: collapse-origin 200ms var(--motion-ease-out);
  }
  .condition-connector { --origin-height: 1.25rem; }
  @keyframes collapse-origin { from { height: var(--origin-height); } to { height: 0; } }
}
.condition-insertion-space { height: 0; }
.condition-insertion-space[data-open] { height: var(--condition-batch-height, 2rem); }
@media (prefers-reduced-motion: no-preference) {
  .condition-insertion-space { transition: height 200ms var(--motion-ease-out); }
}
.condition-drop-row { border-radius: var(--radius-md); }
.condition-drop-row[data-picked] { background-color: color-mix(in oklab, var(--primary) 6%, var(--card)); }
.condition-drop-row[data-lifted] { background-color: var(--accent); }
.condition-drop-row[data-drag-surface] {
  position: fixed;
  inset: 0 auto auto 0;
  width: var(--lift-width);
  max-width: none;
  max-height: none;
  margin: 0;
  overflow: visible;
  background: var(--card);
  color: var(--foreground);
  box-shadow: var(--shadow-popover), 0 0 0 1px var(--border);
  pointer-events: none;
}
.condition-drop-row[data-drag-surface] :deep(*) { pointer-events: none; }
.condition-drop-row[data-drag-count]::before {
  content: attr(data-drag-count);
  position: absolute;
  right: .5rem;
  bottom: 100%;
  border-radius: var(--radius-sm);
  padding: .125rem .375rem;
  background: var(--primary);
  color: var(--primary-foreground);
  font-size: .75rem;
}
@media (prefers-reduced-motion: no-preference) {
  .condition-drop-row[data-edge]::after { animation: panorama-insertion 100ms var(--motion-ease-out); transform-origin: left; }
  @keyframes panorama-insertion { from { opacity: .3; transform: scaleX(.8); } to { opacity: 1; transform: scaleX(1); } }
  .condition-drop-row { transition: background-color 100ms var(--motion-ease-out), opacity 100ms var(--motion-ease-out); }
}
.condition-drop-row[data-edge]::after {
  content: '';
  position: absolute;
  inset-inline: .375rem;
  height: 2px;
  border-radius: 2px;
  background: var(--primary);
  pointer-events: none;
  z-index: 1;
}
.condition-drop-row[data-edge="before"]::after { top: -2px; }
.condition-drop-row[data-edge="after"]::after { bottom: -2px; }
</style>
