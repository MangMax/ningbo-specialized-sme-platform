// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { expect, it } from 'vitest'
import { useTableColumns } from '#core/app/composables/useTableColumns'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'

it('restores visible column order independently for each local user and table', async () => {
  const fields = ['name', 'district', 'address'] as const
  function open(table: string) {
    return mount(defineComponent({
      setup: () => useTableColumns(table, fields, ['name']),
      template: '<div />',
    }))
  }
  const first = open('directory')
  first.vm.configure(['address', 'name', 'district'], ['district'])
  expect(first.vm.visible).toEqual(['address', 'name'])
  first.vm.selectUser('乙')
  await nextTick()
  expect(first.vm.visible).toEqual(fields)
  first.vm.selectUser('默认')
  await nextTick()
  expect(first.vm.visible).toEqual(['address', 'name'])
  first.unmount()
  const other = open('sources')
  expect(other.vm.visible).toEqual(fields)
  other.unmount()
  const reopened = open('directory')
  expect(reopened.vm.visible).toEqual(['address', 'name'])
  reopened.vm.reset()
  expect(reopened.vm.visible).toEqual(fields)
  reopened.unmount()
})

it('switches column preferences when the dictionary changes on the same page', async () => {
  const kind = ref('regions')
  const view = mount(defineComponent({
    setup: () => useTableColumns(() => kind.value, () => kind.value === 'regions' ? ['name', 'parent'] : ['name', 'code']),
    template: '<div />',
  }))
  view.vm.configure(['parent', 'name'], ['name'])
  kind.value = 'titles'
  await nextTick()
  expect(view.vm.visible).toEqual(['name', 'code'])
  kind.value = 'regions'
  await nextTick()
  expect(view.vm.visible).toEqual(['parent'])
  view.unmount()
})

it('keeps keyboard focus on the moved column at an edge and commits a pending user on completion', async () => {
  const view = mount(defineComponent({
    components: { TableColumnSettings },
    setup() {
      const columns = useTableColumns('keyboard', ['a', 'b'] as const)
      return { ...columns, labels: { a: '甲列', b: '乙列' } }
    },
    template: `<TableColumnSettings v-bind="{ user, order, hidden, labels }"
      @configure="configure" @select-user="selectUser" @reset="reset" />`,
  }), { attachTo: document.body, global: { stubs: {
    ModalDialog: { props: ['open'], template: '<div v-if="open"><slot /><slot name="footer" /></div>' },
  } } })
  try {
    await view.get('button').trigger('click')
    const up = view.get<HTMLButtonElement>('[aria-label="上移乙列"]')
    up.element.focus()
    await up.trigger('click')
    expect(document.activeElement?.getAttribute('aria-label')).toBe('下移乙列')
    const input = view.get('input:not([type=checkbox])')
    await input.setValue('核验使用者')
    const done = view.findAll('button').find(button => button.text().includes('完成'))!
    await done.trigger('click')
    expect(view.vm.user).toBe('核验使用者')
    expect(view.vm.visible).toEqual(['a', 'b'])
  } finally {
    view.unmount()
  }
})
