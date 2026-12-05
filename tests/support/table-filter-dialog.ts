import { DOMWrapper, flushPromises, type VueWrapper } from '@vue/test-utils'

export async function openTableFilters(page: VueWrapper) {
  const button = page.findAll('[data-slot="table-toolbar"] button').find(item => item.text().trim() === '筛选')
  if (!button) throw new Error('未找到筛选入口')
  await button.trigger('click')
  await flushPromises()
  const dialog = document.querySelector<HTMLElement>('[role="dialog"][data-state="open"]')
  if (!dialog) throw new Error('筛选对话框未打开')
  return new DOMWrapper(dialog)
}

export async function closeTableFilters(dialog: DOMWrapper<HTMLElement>) {
  await dialog.get('button[aria-label="关闭"]').trigger('click')
  await flushPromises()
}
