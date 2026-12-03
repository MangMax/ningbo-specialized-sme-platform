// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { expect, it } from 'vitest'
import { useTableColumns } from '#core/app/composables/useTableColumns'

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
