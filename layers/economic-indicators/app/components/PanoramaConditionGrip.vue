<script setup lang="ts">
import { inject, onBeforeUnmount, watch } from 'vue'
import { GripVertical } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import type { PanoramaFilter, PanoramaFilterNode } from '../../lib/panorama-filter'
import { conditionMoveKey, type ConditionDrop } from '../composables/panoramaConditionMove'

import { cancelConditionLanding, settleConditionRows } from '../composables/panoramaConditionLanding'

const props = defineProps<{ group: PanoramaFilter; node: PanoramaFilterNode; index: number }>()
const move = inject(conditionMoveKey)!
let pointer: { id: number; touch: boolean; x: number; y: number; startX: number; startY: number; body: HTMLElement; dragging: boolean } | null = null
interface LiftedRow { row: HTMLElement; placeholder: HTMLElement; offsetX: number; offsetY: number }
let lifted: LiftedRow[] = []
function liftRows(handle: HTMLElement, startX: number, startY: number, count: number) {
  const anchor = handle.closest<HTMLElement>('[data-drop-row]')
  if (!anchor || !pointer) return
  const rows = count === 1 ? [anchor] : Array.from(pointer.body.querySelectorAll<HTMLElement>('[data-drop-row][data-picked]'))
    .filter(row => !row.closest('[inert]') && !row.parentElement?.closest('[data-drop-row][data-picked]'))
  const rect = anchor.getBoundingClientRect()
  // Measure before lifting anything. Pack disjoint selections around the grabbed row.
  let height = 0
  const layout = rows.map(row => {
    const bounds = row.getBoundingClientRect()
    if (height > 0) height += 4
    const top = height
    height += bounds.height
    return { row, bounds, top }
  })
  const grabbed = layout.find(entry => entry.row === anchor)
  if (!grabbed) return
  const dialog = pointer.body.closest<HTMLElement>('[role="dialog"]')
  if (dialog) dialog.style.height = dialog.getBoundingClientRect().height + 'px'
  pointer.body.style.overflowAnchor = 'none'
  pointer.body.style.setProperty('--condition-batch-height', height + 'px')
  for (const { row, bounds, top } of layout) {
    const placeholder = document.createElement('div')
    placeholder.className = 'condition-origin-gap'
    placeholder.style.setProperty('--origin-height', bounds.height + 'px')
    placeholder.dataset.dropOwner = row.dataset.dropOwner
    placeholder.dataset.dropRow = row.dataset.dropRow
    placeholder.setAttribute('aria-hidden', 'true')
    row.before(placeholder)
    lifted.push({ row, placeholder, offsetX: startX - rect.left, offsetY: startY - rect.top + grabbed.top - top })
    row.style.setProperty('--lift-width', bounds.width + 'px')
    row.setAttribute('popover', 'manual')
    row.setAttribute('data-drag-surface', '')
    if (row === rows[0] && count > 1) row.dataset.dragCount = count + ' 项'
    row.showPopover()
  }
}
function positionRows(x: number, y: number) {
  for (const { row, offsetX, offsetY } of lifted) {
    row.style.transform = `translate3d(${x - offsetX}px, ${y - offsetY}px, 0)`
  }
}
function lowerRows() {
  for (const { row, placeholder } of lifted) {
    if (row.matches(':popover-open')) row.hidePopover()
    row.removeAttribute('popover')
    row.removeAttribute('data-drag-surface')
    row.removeAttribute('data-drag-count')
    row.style.removeProperty('--lift-width')
    row.style.removeProperty('transform')
    placeholder.remove()
  }
  if (pointer?.body.style.getPropertyValue('--condition-batch-height')) {
    pointer.body.style.removeProperty('--condition-batch-height')
    pointer.body.style.removeProperty('overflow-anchor')
    pointer.body.closest<HTMLElement>('[role="dialog"]')?.style.removeProperty('height')
  }
  lifted = []
}
let frame = 0
let lastFrame = 0
let lastSample: { x: number; y: number; scroll: number } | undefined
let suppressClick = false
function down(e: PointerEvent) {
  if (!e.isPrimary || e.button !== 0) return
  const handle = e.currentTarget as HTMLElement
  const body = handle.closest<HTMLElement>('.panorama-filter-scroll')
  if (!body) return
  cancelConditionLanding(body)
  handle.setPointerCapture(e.pointerId)
  suppressClick = false
  pointer = { id: e.pointerId, touch: e.pointerType === 'touch', x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, body, dragging: false }
}
function destination(x: number, y: number) {
  const hit = document.elementFromPoint(x, y)
  if (!hit || !pointer?.body.contains(hit)) return null
  const group = hit.closest<HTMLElement>('[data-condition-group]')
  const path = group?.dataset.conditionGroup
  if (!path) return null
  // A narrow band on a subgroup's outer edge belongs to its parent list.
  // The rest of its header/body remains available for dropping into the group.
  let row = hit.closest<HTMLElement>('[data-drop-row]')
  while (row) {
    const { top, bottom } = row.getBoundingClientRect()
    const owner = row.dataset.dropOwner!
    const edge = Math.min(pointer?.touch ? 18 : 10, (bottom - top) / 3)
    const inside = y >= top && y <= bottom
    if (inside && (owner === path || y - top < edge || bottom - y < edge)) {
      const index = Number(row.dataset.dropRow) + Number(y > (top + bottom) / 2)
      const accepts = row.classList.contains('condition-drop-row') ? move.canPreview : move.canDrop
      return accepts(owner, index) ? { path: owner, index } : null
    }
    row = row.parentElement?.closest<HTMLElement>('[data-drop-row]') ?? null
  }
  const gap = hit.closest<HTMLElement>('[data-drop-gap]')
  if (gap) {
    const index = Number(gap.dataset.dropGap)
    return move.canPreview(path, index) ? { path, index } : null
  }
  return move.canPreview(path) ? { path } : null
}
function track(now: number) {
  if (!pointer?.dragging) return
  if (!move.source.value) { finish(null); return }
  const elapsed = Math.min(now - lastFrame, 32)
  lastFrame = now
  const { body, x, y } = pointer
  positionRows(x, y)
  const bounds = body.getBoundingClientRect()
  if (x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom) {
    const above = Math.max(0, 1 - (y - bounds.top) / 44)
    const below = Math.max(0, 1 - (bounds.bottom - y) / 44)
    body.scrollTop += (below * below - above * above) * elapsed * .7
  }
  if (lastSample?.x !== x || lastSample.y !== y || lastSample.scroll !== body.scrollTop) {
    lastSample = { x, y, scroll: body.scrollTop }
    const next = destination(x, y)
    const prior = move.hover.value
    if (next?.index !== prior?.index || next?.path !== prior?.path) move.hover.value = next
  }
  frame = requestAnimationFrame(track)
}
function motion(e: PointerEvent) {
  if (!pointer || pointer.id !== e.pointerId) return
  pointer.x = e.clientX
  pointer.y = e.clientY
  if (pointer.dragging || Math.hypot(e.clientX - pointer.startX, e.clientY - pointer.startY) < (pointer.touch ? 8 : 5)) return
  pointer.dragging = true
  suppressClick = true
  move.start(props.group, props.node)
  if (move.source.value) {
    liftRows(e.currentTarget as HTMLElement, pointer.startX, pointer.startY, move.source.value.items.length)
  }
  lastFrame = performance.now()
  track(lastFrame)
}
function up(e: PointerEvent) {
  if (pointer?.id !== e.pointerId) return
  if (!pointer.dragging) { stop(); return }
  const atPreview = lastSample?.x === e.clientX && lastSample.y === e.clientY && lastSample.scroll === pointer.body.scrollTop
  const point = atPreview ? move.hover.value : destination(e.clientX, e.clientY)
  positionRows(e.clientX, e.clientY)
  finish(point)
}
function cancelPointer(e: PointerEvent) {
  if (pointer?.id === e.pointerId) finish(null)
}
function captureLayout(body: HTMLElement, relocating: boolean) {
  const gaps = Array.from(body.querySelectorAll<HTMLElement>('.condition-insertion-space'))
    .map(element => ({ element, height: element.getBoundingClientRect().height, open: element.hasAttribute('data-open') }))
    .filter(gap => gap.height > 0)
  const origins = new Map(lifted.map(({ row, placeholder }) => {
    const connector = placeholder.parentElement?.querySelector<HTMLElement>(':scope > .condition-connector')
    return [row, { height: placeholder.getBoundingClientRect().height, connectorHeight: connector?.offsetHeight ?? 0 }]
  }))
  return (rows: HTMLElement[], options: KeyframeAnimationOptions) => {
    // The old slot may disappear (empty group or list tail). Its successor is
    // the insertion space immediately before the first row in the final order.
    const slot = rows[0]?.parentElement?.querySelector<HTMLElement>(':scope > .condition-insertion-space')
    const heights = new Map<HTMLElement, number>()
    for (const gap of gaps) {
      const element = relocating && gap.open && slot ? slot : gap.element
      if (element.isConnected) heights.set(element, (heights.get(element) ?? 0) + gap.height)
    }
    const animations = Array.from(heights, ([element, height]) => element.animate([
      { height: height + 'px' }, { height: '0px' },
    ], options))
    for (const row of rows) {
      const origin = relocating ? undefined : origins.get(row)
      const missing = row.offsetHeight - (origin?.height ?? 0)
      if (missing > 0) animations.push(row.animate([
        { marginBottom: -missing + 'px' }, { marginBottom: '0px' },
      ], options))
      const connector = row.parentElement?.querySelector<HTMLElement>(':scope > .condition-connector')
      const connectorHeight = origin?.connectorHeight ?? 0
      if (connector && connectorHeight < connector.offsetHeight) animations.push(connector.animate([
        { height: connectorHeight + 'px', minHeight: '0', overflow: 'hidden' },
        { height: connector.offsetHeight + 'px', minHeight: '0', overflow: 'hidden' },
      ], options))
    }
    return animations
  }
}
function finish(point: ConditionDrop | null) {
  if (!pointer?.dragging) { stop(); return }
  const body = pointer.body
  const released = !matchMedia('(prefers-reduced-motion: reduce)').matches
    ? lifted.map(({ row }) => ({ id: row.dataset.conditionId!, rect: row.getBoundingClientRect() }))
    : []
  const animateLayout = released.length ? captureLayout(body, !!point && move.canDrop(point.path, point.index)) : undefined
  stop()
  move.drop(point)
  settleConditionRows(body, released, animateLayout)
}
function stop() {
  cancelAnimationFrame(frame)
  lowerRows()
  pointer = null
  lastSample = undefined
}
function choose(e: MouseEvent) {
  if (e.detail && suppressClick) return
  if (move.source.value?.node === props.node) move.cancel()
  else move.start(props.group, props.node, true)
}
watch(move.source, source => {
  if (!source && pointer?.dragging) finish(null)
})
onBeforeUnmount(() => {
  stop()
  if (move.source.value?.node === props.node) move.cancel()
})
</script>
<template>
  <Button type="button" data-condition-grip :aria-pressed="move.source.value?.node === node" size="icon-sm" variant="ghost" class="shrink-0 touch-none cursor-grab text-muted-foreground active:cursor-grabbing active:bg-accent"
    :aria-label="('rules' in node ? '移动条件组 ' : '移动条件 ') + (index + 1)" title="拖到目标位置，或点击选择插入位置"
    @pointerdown="down" @pointermove="motion" @pointerup="up" @pointercancel="cancelPointer" @lostpointercapture="cancelPointer" @click="choose">
    <GripVertical aria-hidden="true" />
  </Button>
</template>
