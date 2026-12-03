import { useStorage } from '@vueuse/core'
import { computed, toValue, type MaybeRefOrGetter } from 'vue'

/** The app has no account session. A named local profile can be shared by all tables. */
export function useTableColumns<Field extends string>(table: MaybeRefOrGetter<string>, fields: MaybeRefOrGetter<readonly Field[]>, required: readonly Field[] = []) {
  const options = { initOnMounted: true, writeDefaults: false, flush: 'sync' as const }
  const user = useStorage('table-preferences:user', '默认', undefined, options)
  const key = computed(() => 'table-preferences:' + JSON.stringify([user.value, toValue(table)]))
  const saved = useStorage(key, { order: [] as Field[], hidden: [] as Field[] }, undefined, options)
  const order = computed(() => [...new Set([...saved.value.order.filter(field => toValue(fields).includes(field)), ...toValue(fields)])])
  const hidden = computed(() => saved.value.hidden.filter(field => toValue(fields).includes(field) && !required.includes(field)))
  const visible = computed(() => order.value.filter(field => !hidden.value.includes(field)))

  function configure(order: Field[], hidden: Field[]) {
    saved.value = { order, hidden }
  }
  function reset() {
    configure([], [])
  }
  function selectUser(name: string) {
    if (name.trim()) user.value = name.trim()
  }
  return { user, order, hidden, visible, configure, reset, selectUser }
}
