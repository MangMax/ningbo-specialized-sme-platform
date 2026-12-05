// @vitest-environment jsdom
import { DOMWrapper, flushPromises, mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import PanoramaFilters from '../../../layers/economic-indicators/app/components/PanoramaFilters.vue'
import type { PanoramaConditions } from '../../../layers/economic-indicators/lib/panorama'

async function click(text: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(el => el.textContent?.trim() === text)
  expect(button, text).toBeTruthy()
  await new DOMWrapper(button!).trigger('click')
  await flushPromises()
}
const conditions: PanoramaConditions = {
  year: 2026, basis: '年度实绩', sorts: [], filter: { mode: 'any', rules: [
    {field:'name',op:'contains',value:'零部件'}, {field:'district',op:'eq',value:'鄞州区'}, {field:'rdExpense@-1',op:'gt',value:'100'},
  ] },
}
it('groups two existing conditions, keeps cancellation local, and applies the nested query', async () => {
  const wrapper = mount(PanoramaFilters, { attachTo: document.body, props: {conditions} })
  try {
    const groupLastTwo = async () => {
      await click('筛选')
      await click('组合已有条件')
      for (const i of [2,3]) await new DOMWrapper(document.querySelector<HTMLButtonElement>('[aria-label="选择第 '+i+' 项"]')!).trigger('click')
      await click('组成条件组')
    }
    await groupLastTwo()
    await click('取消')
    expect(wrapper.emitted('apply')).toBeUndefined()
    await groupLastTwo()
    await new DOMWrapper(document.querySelector('form')!).trigger('submit')
    expect(wrapper.emitted('apply')?.[0]?.[0]).toMatchObject({ filter: { mode: 'any', rules: [
      {field:'name',op:'contains',value:'零部件'}, {mode:'all', rules:[
        {field:'district',op:'eq',value:'鄞州区'}, {field:'rdExpense@-1',op:'gt',value:'100'},
      ]},
    ] } })
    expect(conditions.filter?.rules).toHaveLength(3)
  } finally { wrapper.unmount() }
})
it('reopens a previously entered boolean expression and preserves its query on apply', async () => {
  const value = '[区县] = "鄞州区" 或 ([营业收入 2025年] > 500 且 [研发费用 2024年] > 200)'
  const filter = {mode:'all' as const,rules:[{field:'expression',op:'eq' as const,value}]}
  const wrapper = mount(PanoramaFilters, {attachTo: document.body, props:{conditions:{...conditions, filter}}})
  try {
    await click('筛选')
    expect(document.querySelectorAll('button[aria-label^="编辑算式"]')).toHaveLength(3)
    await new DOMWrapper(document.querySelector('form')!).trigger('submit')
    expect(wrapper.emitted('apply')?.[0]?.[0]).toMatchObject({filter})
  } finally { wrapper.unmount() }
})
it('restores a deleted subgroup with its membership and comparison values intact', async () => {
  const filter = {mode:'any' as const,rules:[{mode:'all' as const,rules:[{field:'name',op:'contains' as const,value:'电子'}]}]}
  const wrapper = mount(PanoramaFilters, {attachTo: document.body, props:{conditions:{...conditions, filter}}})
  try {
    await click('筛选')
    await new DOMWrapper(document.querySelectorAll<HTMLButtonElement>('[aria-label="第 1 项操作"]')[1]!).trigger('keydown',{key:'Enter'})
    await flushPromises()
    const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent?.trim() === '删除条件组')!
    await new DOMWrapper(remove).trigger('click')
    await flushPromises()
    expect(document.querySelector('[aria-label="比较值"]')).toBeNull()
    await click('撤销')
    expect(document.querySelector<HTMLInputElement>('[aria-label="比较值"]')?.value).toBe('电子')
    await new DOMWrapper(document.querySelector('form')!).trigger('submit')
    expect(wrapper.emitted('apply')?.[0]?.[0]).toMatchObject({filter})
  } finally { wrapper.unmount() }
})
