import { computed, provide, ref, shallowRef, type InjectionKey, type Ref } from 'vue'
import { filterDepthLimit, type PanoramaFilter, type PanoramaFilterNode } from '../../lib/panorama-filter'

export interface ConditionDrop { path: string; index?: number }
interface MoveItem { group: PanoramaFilter; node: PanoramaFilterNode }
interface MoveSource { node: PanoramaFilterNode; items: MoveItem[] }
function provideMove(root: Ref<PanoramaFilter>, remember: (undo: () => void, node: PanoramaFilterNode, nodes: PanoramaFilterNode[]) => void) {
  const ids = new WeakMap<object, number>()
  let serial = 0

  function nodeKey(item: object) {
    if (!ids.has(item)) ids.set(item, ++serial)
    return ids.get(item)!
  }
  const source = shallowRef<MoveSource | null>(null)
  const hover = shallowRef<ConditionDrop | null>(null)
  const choosing = ref(false)
  const multiple = ref(false)
  const selected = ref(new Set<PanoramaFilterNode>())
  function endSelection() {
    cancel()
    selected.value.clear()
    multiple.value = false
  }
  function check(node: PanoramaFilterNode, checked: boolean) {
    cancel()
    if (checked) selected.value.add(node)
    else selected.value.delete(node)
  }
  const ordered = computed(() => {
    const items: MoveItem[] = []
    function visit(group: PanoramaFilter) {
      for (const node of group.rules) {
        if (selected.value.has(node)) items.push({ group, node })
        else if ('rules' in node) visit(node)
      }
    }
    visit(root.value)
    return items
  })
  const enabled = computed(() => root.value.rules.length > 1 || root.value.rules.some(node => 'rules' in node))
  const destinations = computed(() => {
    const result = new Map<string, PanoramaFilter>()
    const active = source.value
    if (!active) return result
    function height(node: PanoramaFilterNode): number {
      return 'rules' in node ? 1 + Math.max(0, ...node.rules.map(height)) : 0
    }
    const moving = new Set(active.items.map(item => item.node))
    const subtreeHeight = Math.max(...active.items.map(item => height(item.node)))
    function visit(group: PanoramaFilter, path: string, depth: number) {
      if (moving.has(group) || depth + subtreeHeight > filterDepthLimit) return
      result.set(path, group)
      group.rules.forEach((node, index) => {
        if ('rules' in node) visit(node, path + '-' + index, depth + 1)
      })
    }
    visit(root.value, 'root', 1)
    return result
  })
  function cancel() {
    source.value = null
    hover.value = null
    choosing.value = false
  }
  function start(group: PanoramaFilter, node: PanoramaFilterNode, pick = false) {
    const items = multiple.value ? ordered.value : [{ group, node }]
    if (!items.some(item => item.node === node)) return
    source.value = { node, items }
    choosing.value = pick
    hover.value = null
  }
  function canPreview(path: string, index?: number) {
    const target = destinations.value.get(path)
    if (!target) return false
    const slot = index ?? target.rules.length
    return Number.isInteger(slot) && slot >= 0 && slot <= target.rules.length
  }
  function canDrop(path: string, index?: number) {
    if (!canPreview(path, index)) return false
    const target = destinations.value.get(path)!
    const slot = index ?? target.rules.length
    const items = source.value!.items
    if (items.some(item => item.group !== target)) return true
    const first = target.rules.indexOf(items[0]!.node)
    const contiguous = items.every((item, i) => target.rules[first + i] === item.node)
    return !contiguous || slot < first || slot > first + items.length
  }
  function drop(point: ConditionDrop | null) {
    const target = point && canDrop(point.path, point.index) ? destinations.value.get(point.path) : undefined
    const active = source.value
    cancel()
    if (!active || !target) return
    const snapshots = new Map<PanoramaFilter, PanoramaFilterNode[]>()
    function save(group: PanoramaFilter) {
      if (!snapshots.has(group)) snapshots.set(group, group.rules.slice())
    }
    const originalSlot = point?.index ?? target.rules.length
    const moved = new Set(active.items.map(item => item.node))
    const slot = target.rules.slice(0, originalSlot).filter(node => !moved.has(node)).length
    save(target)
    for (const { group, node } of active.items) {
      save(group)
      group.rules.splice(group.rules.indexOf(node), 1)
    }
    target.rules.splice(slot, 0, ...moved)
    function prune(parent: PanoramaFilter) {
      for (let i = parent.rules.length - 1; i >= 0; i--) {
        const child = parent.rules[i]!
        if (!('rules' in child)) continue
        prune(child)
        if (!child.rules.length && snapshots.has(child)) {
          save(parent)
          parent.rules.splice(i, 1)
        }
      }
    }
    prune(root.value)
    endSelection()
    remember(() => {
      for (const [group, before] of snapshots) group.rules.splice(0, group.rules.length, ...before)
    }, active.node, [...moved])
  }
  return { nodeKey, multiple, selected, ordered, check, endSelection, enabled, source, hover, choosing, cancel, start, canPreview, canDrop, drop }
}
export const conditionMoveKey: InjectionKey<ReturnType<typeof provideMove>> = Symbol('conditionMove')
export function provideConditionMove(root: Ref<PanoramaFilter>, remember: (undo: () => void, node: PanoramaFilterNode, nodes: PanoramaFilterNode[]) => void) {
  const state = provideMove(root, remember)
  provide(conditionMoveKey, state)
  return state
}
