import { nextTick } from 'vue'

interface RowPosition { id: string; rect: DOMRect }
type AnimateLayout = (rows: HTMLElement[], timing: KeyframeAnimationOptions) => Animation[]
let revision = 0

export function cancelConditionLanding(body: HTMLElement) {
  if (!body.hasAttribute('data-landing')) return
  for (const animation of body.getAnimations({ subtree: true })) {
    if (animation.id === 'condition-landing') animation.cancel()
  }
  delete body.dataset.landing
}

export function conditionRow(body: HTMLElement, id: string | number) {
  return Array.from(body.querySelectorAll<HTMLElement>(`[data-condition-id="${id}"]`))
    .find(candidate => !candidate.closest('[inert]'))
}

// A move inserts one contiguous block. Anchor its departing space to the next
// untouched sibling so keyed reordering cannot carry that space back with it.
export function captureUndoLayout(body: HTMLElement, ids: string[]): AnimateLayout | undefined {
  const folds = ids.flatMap(id => {
    const fold = conditionRow(body, id)?.closest<HTMLElement>('.condition-fold')
    return fold ? [fold] : []
  })
  const first = folds[0]
  const last = folds.at(-1)
  const list = first?.parentElement
  if (!list || !first || !last) return
  const after = last.nextElementSibling
  const bottomMargin = parseFloat(getComputedStyle(last).marginBottom) || 0
  const height = last.getBoundingClientRect().bottom + bottomMargin - first.getBoundingClientRect().top
  const previousGroups = new Set(Array.from(body.querySelectorAll<HTMLElement>('[data-condition-group]'),
    group => group.closest<HTMLElement>('[data-condition-id]')?.dataset.conditionId))
  return (rows, timing) => {
    const gap = document.createElement('div')
    gap.setAttribute('aria-hidden', 'true')
    gap.style.margin = '0'
    list.insertBefore(gap, after?.parentElement === list ? after : null)
    const closing = gap.animate([{ height: height + 'px' }, { height: '0px' }], timing)
    void closing.finished.then(() => gap.remove(), () => gap.remove())
    // A pruned parent can reappear on undo. Expand its header and children
    // together, counting that group's height only once.
    const opening = new Set<HTMLElement>()
    for (const row of rows) {
      let block = row
      let parent = row.parentElement?.closest<HTMLElement>('[data-condition-id]')
      while (parent) {
        if (!previousGroups.has(parent.dataset.conditionId)) block = parent
        parent = parent.parentElement?.closest<HTMLElement>('[data-condition-id]')
      }
      const fold = block.closest<HTMLElement>('.condition-fold')
      if (fold) opening.add(fold)
    }
    const animations = [closing]
    for (const fold of opening) {
      const margin = getComputedStyle(fold).marginBottom
      animations.push(fold.animate([
        { marginBottom: -fold.getBoundingClientRect().height + 'px' }, { marginBottom: margin },
      ], timing))
    }
    return animations
  }
}

export function settleConditionRows(body: HTMLElement, released: RowPosition[], animateLayout?: AnimateLayout) {
  if (!released.length) return
  const marker = String(++revision)
  body.dataset.landing = marker
  void nextTick(() => {
    if (body.dataset.landing !== marker) return
    // The destination can mount a new row when a selection crosses group boundaries.
    const timing = { id: 'condition-landing', duration: 200, easing: getComputedStyle(body).getPropertyValue('--motion-ease-out').trim() }
    const destinations = released.flatMap(({ id, rect }) => {
      const row = conditionRow(body, id)
      return row ? [{ row, rect }] : []
    })
    const animations = animateLayout?.(destinations.map(entry => entry.row), timing) ?? []
    for (const { row, rect } of destinations) {
      const target = row.getBoundingClientRect()
      const x = rect.left - target.left
      const y = rect.top - target.top
      if (Math.abs(x) + Math.abs(y) < 1) continue
      const animation = row.animate([
        { transform: `translate(${x}px,${y}px)`, backgroundColor: 'var(--card)', zIndex: '2', boxShadow: 'var(--shadow-popover)' },
        { transform: 'translate(0,0)', backgroundColor: getComputedStyle(row).backgroundColor, zIndex: '2', boxShadow: 'none' },
      ], timing)
      animations.push(animation)
    }
    void Promise.allSettled(animations.map(animation => animation.finished)).then(() => {
      if (body.dataset.landing === marker) delete body.dataset.landing
    })
  })
}
