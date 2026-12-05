// @vitest-environment jsdom
import { openTableFilters, closeTableFilters } from '../../support/table-filter-dialog'
import { flushPromises, mount } from '@vue/test-utils'
import { PiniaColada } from '@pinia/colada'
import { createPinia } from 'pinia'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { RouterLink, createMemoryHistory, createRouter, useRoute, useRouter } from 'vue-router'
import { Select } from '../../../layers/core/app/components/ui/select'
import EnterpriseBatchSupplementDrawer from '../../../layers/core/app/components/enterprise-library/EnterpriseBatchSupplementDrawer.vue'
import Page from '../../../layers/lead-lists/app/pages/lead-lists/index.vue'
import type { LeadCatalog, LeadRow, LeadVersionSummary } from '../../../layers/lead-lists/lib/contracts'

const version = (id: number, series: string, channel: string, listType: string, acquiredOn: string): LeadVersionSummary => ({
  id, series, channel, listType, acquiredOn, sourceCount: 1, rowCount: 1, linkedRowCount: 0, sources: [{ id, sourceLabel: null, acquiredOn, rowCount: 1, linkedRowCount: 0, fileId: id, fileName: `${series}.xlsx`, filePath: `${series}.xlsx`, fileAvailable: true }],
})

const catalog: LeadCatalog = {
  channels: [{ code: 'research', name: '调研走访' }, { code: 'partner', name: '合作机构' }],
  listTypes: [{ code: 'lead', name: '线索名单' }, { code: 'service', name: '服务需求' }],
  versions: [
    version(1, '园区走访', 'research', 'lead', '2026-10-08'),
    version(2, '融资对接', 'partner', 'service', '2026-11-06'),
    version(3, '重点走访', 'research', 'service', '2026-11-05'),
  ],
}
const nativeAnimate = Object.getOwnPropertyDescriptor(Element.prototype, 'animate')
beforeAll(() => { Reflect.deleteProperty(Element.prototype, 'animate') })
afterAll(() => { if (nativeAnimate) Object.defineProperty(Element.prototype, 'animate', nativeAnimate) })
afterEach(() => vi.unstubAllGlobals())

async function render(path = '/lead-lists', data = catalog, rows: LeadRow[] = [
  { id: 1, sourceId: 1, rowNumber: 2, name: '待走访企业', uscc: null, district: null, note: null, enterpriseId: null },
]) {
  const fetch = vi.fn(async (url: string, options?: { query?: { page: number; pageSize: number; linked?: string; sourceId?: number } }): Promise<unknown> => {
    if (url === '/api/lead-lists/versions') return data
    const item = data.versions.find(item => url === `/api/lead-lists/versions/${item.id}`)
    if (url.endsWith('/identities')) return []
    if (item && options?.query) {
      const { page, pageSize, linked, sourceId } = options.query
      const matches = rows.filter(row => (!sourceId || row.sourceId === sourceId) &&
        (linked === 'linked' ? row.enterpriseId !== null : linked === 'unlinked' ? row.enterpriseId === null : true))
      return { ...item, rows: matches.slice((page - 1) * pageSize, page * pageSize), total: matches.length, page, pageSize,
        rowCount: rows.length, linkedRowCount: rows.filter(row => row.enterpriseId !== null).length }
    }
    throw new Error('名单不存在')
  })
  vi.stubGlobal('$fetch', fetch)
  vi.stubGlobal('useRoute', useRoute)
  vi.stubGlobal('useRouter', useRouter)
  vi.stubGlobal('useHead', vi.fn())
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/lead-lists', component: Page }],
  })
  await router.push(path)
  await router.isReady()
  const view = mount(Page, { attachTo: document.body, global: {
    plugins: [router, createPinia(), PiniaColada], components: { NuxtLink: RouterLink },
    stubs: { LeadListRegistration: true, EnterpriseBatchSupplementDrawer: true, LeadListExport: true },
  } })
  await flushPromises()
  const ids = () => view.findAll('[data-lead-version]').map(link => link.attributes('data-lead-version'))
  const filter = async (id: string, value: string) => {
    const dialog = await openTableFilters(view)
    const control = view.findAllComponents(Select).find(select => select.find(`#lead-catalog-${id}`).exists())
    expect(control).toBeDefined()
    control!.vm.$emit('update:modelValue', value)
    await closeTableFilters(dialog)
    await flushPromises()
  }
  return { router, view, fetch, ids, filter }
}

it('shows known types and sources in the directory and intersects the two filters', async () => {
  const { router, view, fetch, ids, filter } = await render()
  try {
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/lead-lists/versions'])
    expect(ids()).toEqual(['2', '3', '1'])
    expect(view.get('[aria-label="名单目录"] table').text()).toContain('合作机构')
    expect(view.get('[aria-label="名单目录"] table').text()).toContain('线索名单')
    const sidebar = view.get('[aria-label="名单筛选侧栏"]')
    expect(sidebar.get('ul[aria-label="名单来源"]').text()).toContain('合作机构')
    const tab = (name: string) => sidebar.findAll('[role="tab"]').find(item => item.text() === name)!
    const choose = (name: string) => sidebar.get('ul').findAll('button').find(item => item.text().startsWith(name))!
    await tab('名单类型').trigger('keydown', { key: 'Enter' })
    expect(sidebar.get('ul[aria-label="名单类型"]').text()).toContain('线索名单')
    await choose('服务需求').trigger('click')
    await flushPromises()
    expect(ids()).toEqual(['2', '3'])
    await tab('名单来源').trigger('keydown', { key: 'Enter' })
    const research = choose('调研走访')
    expect(research.get('[aria-label="1 份名单"]').text()).toBe('1')
    await research.trigger('click')
    await flushPromises()
    expect(ids()).toEqual(['3'])
    expect(router.currentRoute.value.query).toEqual({ listType: 'service', channel: 'research' })
    expect(research.attributes('aria-pressed')).toBe('true')
    await view.get('[aria-label="移除筛选条件:名单来源：调研走访"]').trigger('click')
    await flushPromises()
    expect(ids()).toEqual(['2', '3'])
    await filter('series', 'value:园区走访')
    expect(view.text()).toContain('没有符合条件的名单')
    await view.findAll('button').find(button => button.text() === '清除筛选')!.trigger('click')
    await flushPromises()
    expect(ids()).toEqual(['2', '3', '1'])
  } finally { view.unmount() }
})

it('opens one version and returns to the same filtered page with focus on that version link', async () => {
  const { router, view, fetch, ids } = await render('/lead-lists?listType=service&page=2&pageSize=1')
  try {
    expect(ids()).toEqual(['3'])
    await view.get('[data-lead-version="3"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({ version: '3', listType: 'service', page: '2', pageSize: '1' })
    expect(fetch).toHaveBeenCalledWith('/api/lead-lists/versions/3', { query: { page: 1, pageSize: 25, sourceId: undefined, linked: 'all' } })
    expect(view.get('[aria-label="名单企业"]').text()).toContain('待走访企业')
    expect(view.text()).toContain('来源 调研走访')
    await view.findAll('a').find(link => link.text().includes('返回名单目录'))!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ listType: 'service', page: '2', pageSize: '1' })
    expect(ids()).toEqual(['3'])
    expect(document.activeElement).toBe(view.get('[data-lead-version="3"]').element)
  } finally { view.unmount() }
})

it('keeps the add action available when there are no lists', async () => {
  const { view, fetch } = await render('/lead-lists', { ...catalog, versions: [] })
  try {
    expect(view.text()).toContain('还没有名单')
    expect(view.findAll('button').filter(button => button.text() === '新增名单')).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally { view.unmount() }
})

it('searches every catalog source across dozens of categories without changing the conditions until selection', async () => {
  const additional = Array.from({ length: 40 }, (_, i) => ({ code: `district-${i}`, name: `园区 ${String(i).padStart(2, '0')}` }))
  const { view, ids } = await render('/lead-lists', {
    ...catalog,
    channels: [...catalog.channels, ...additional],
    versions: [...catalog.versions, ...additional.map((item, i) => version(i + 4, item.name, item.code, 'lead', '2026-11-07'))],
  })
  try {
    const sidebar = view.get('[aria-label="名单筛选侧栏"]')
    expect(sidebar.get('ul[aria-label="名单来源"]').findAll('li')).toHaveLength(43)
    await sidebar.get('input[aria-label="搜索名单来源"]').setValue('园区 39')
    const choices = sidebar.get('ul[aria-label="名单来源"]').findAll('button')
    expect(choices).toHaveLength(2)
    expect(choices[1]!.text()).toContain('园区 39')
    expect(ids()).toHaveLength(25)
    await choices[1]!.trigger('click')
    await flushPromises()
    expect(ids()).toEqual(['43'])
    expect(choices[1]!.attributes('aria-pressed')).toBe('true')
  } finally { view.unmount() }
})


const batchRows = Array.from({ length: 203 }, (_, i): LeadRow => ({
  id: i + 1, sourceId: 1, rowNumber: i + 2, name: `企业 ${i + 1}`, uscc: null, district: null, note: null,
  enterpriseId: i === 1 ? 50 : null,
}))

it('selects unlinked rows across pages, caps the version batch and clears on version change', async () => {
  const { view, router } = await render('/lead-lists?version=1', catalog, batchRows)
  try {
    const header = () => view.get('[role="checkbox"][aria-label="全选本页未关联行"]')
    const row = (id: number) => view.get(`[role="checkbox"][aria-label="选择第 ${id + 1} 行：企业 ${id}"]`)
    const action = (label: string) => view.findAll('button').find(button => button.text() === label)!
    expect(row(2).attributes('disabled')).toBeDefined()
    await row(1).trigger('click')
    expect(header().attributes('aria-checked')).toBe('mixed')
    await header().trigger('click')
    expect(header().attributes('aria-checked')).toBe('true')
    expect(action('批量补充到基础库（24）')).toBeDefined()
    await view.get('button[aria-label="下一页"]').trigger('click')
    await flushPromises()
    expect(header().attributes('aria-checked')).toBe('false')
    await header().trigger('click')
    expect(action('批量补充到基础库（49）')).toBeDefined()
    await header().trigger('click')
    expect(action('批量补充到基础库（24）')).toBeDefined()
    expect(view.text()).toContain('每批最多 200 行')
    await action('选择前 200 行').trigger('click')
    await flushPromises()
    await action('批量补充到基础库（200）').trigger('click')
    const drawer = () => view.findComponent(EnterpriseBatchSupplementDrawer)
    const keys = drawer().props('rows').map(row => row.key)
    expect(keys).toHaveLength(200)
    expect(keys).not.toContain('2')
    expect(keys.at(-1)).toBe('201')
    await router.push('/lead-lists?version=2')
    await flushPromises()
    expect(drawer().exists()).toBe(false)
    expect(view.text()).toContain('已选 0 行')
  } finally { view.unmount() }
})

it('submits both decision types, preserves the review on conflict and shares the drawer with single-row actions', async () => {
  const rows = batchRows.slice(0, 4)
  const { view, fetch } = await render('/lead-lists?version=1', catalog, rows)
  try {
    await view.get('button[aria-label="补充企业基础库：企业 1"]').trigger('click')
    const drawer = () => view.getComponent(EnterpriseBatchSupplementDrawer)
    expect(drawer().props('rows').map(row => row.key)).toEqual(['1'])
    drawer().vm.$emit('update:open', false)
    await view.get('[role="checkbox"][aria-label="选择第 2 行：企业 1"]').trigger('click')
    await view.get('[role="checkbox"][aria-label="选择第 4 行：企业 3"]').trigger('click')
    await view.findAll('button').find(button => button.text() === '批量补充到基础库（2）')!.trigger('click')
    const reviewRows = drawer().props('rows')
    const decisions = [
      { key: '1', action: 'create' as const, fields: { name: '已核对企业 1' } },
      { key: '3', action: 'attach' as const, enterpriseId: 51, expectedRevision: 3, fields: {} },
    ]
    fetch.mockRejectedValueOnce({ data: { data: { code: 'enterprise_changed' } } })
    drawer().vm.$emit('submit', decisions)
    await flushPromises()
    expect(drawer().props('rows')).toBe(reviewRows)
    expect(drawer().props('submitError')).toBe('企业资料已变更，请重新查询后再提交。')
    expect(drawer().props('submitting')).toBe(false)

    fetch.mockImplementationOnce(async () => {
      rows[0] = { ...rows[0]!, enterpriseId: 52 }
      rows[2] = { ...rows[2]!, enterpriseId: 51 }
      return { rows: [{ rowId: 1, enterpriseId: 52 }, { rowId: 3, enterpriseId: 51 }] }
    })
    drawer().vm.$emit('submit', decisions)
    await flushPromises()
    const requests = fetch.mock.calls.filter(([url]) => url.endsWith('/supplement'))
    expect(requests).toEqual(Array.from({ length: 2 }, () => ['/api/lead-lists/versions/1/supplement', {
      method: 'POST', headers: { 'X-Lead-List-Browser': '1' },
      body: { decisions: [
        { rowId: 1, action: 'create', fields: { name: '已核对企业 1' } },
        { rowId: 3, action: 'attach', enterpriseId: 51, expectedRevision: 3, fields: {} },
      ] },
    }]))
    expect(fetch.mock.calls.filter(([url]) => url === '/api/lead-lists/versions/1')).toHaveLength(2)
    expect(view.findComponent(EnterpriseBatchSupplementDrawer).exists()).toBe(false)
    expect(view.text()).toContain('已选 0 行')
    expect(view.get('[role="checkbox"][aria-label="选择第 2 行：企业 1"]').attributes('disabled')).toBeDefined()
  } finally { view.unmount() }
})

it('retains the successful rows and page after a filter failure and retries the selected source', async () => {
  const sources = [{ ...catalog.versions[0]!.sources[0]!, sourceLabel: '鄞州' },
    { ...catalog.versions[0]!.sources[0]!, id: 2, sourceLabel: '镇海' }]
  const data = { ...catalog, versions: [{ ...catalog.versions[0]!, sources, sourceCount: 2 }] }
  const { view, fetch } = await render('/lead-lists?version=1', data, [
    { ...batchRows[0]!, sourceId: 1, name: '鄞州企业' }, { ...batchRows[1]!, sourceId: 2, name: '镇海企业' },
  ])
  try {
    const table = () => view.get('[aria-label="名单企业"]')
    fetch.mockRejectedValueOnce(new Error('network'))
    await view.findAll('button').find(b => b.text().includes('镇海 ·'))!.trigger('click')
    await flushPromises()
    expect(view.text()).toContain('名单详情加载失败')
    expect(table().text()).toContain('鄞州企业')
    expect(view.get('[aria-label="补充企业基础库：鄞州企业"]').attributes('disabled')).toBeDefined()
    await view.findAll('button').find(b => /重试|重新加载/.test(b.text()))!.trigger('click')
    await flushPromises()
    expect(view.text()).not.toContain('名单详情加载失败')
    expect(table().text()).not.toContain('鄞州企业')
    expect(table().text()).toContain('镇海企业')
    expect(fetch).toHaveBeenLastCalledWith('/api/lead-lists/versions/1', { query: { page: 1, pageSize: 25, sourceId: 2, linked: 'all' } })
  } finally { view.unmount() }
})

it('sorts the whole filtered catalog before pagination and keeps the order on return', async () => {
  const { view, ids } = await render('/lead-lists?listType=service&pageSize=1')
  try {
    await view.get('th button[aria-label="按获取日期排序"]').trigger('click')
    await flushPromises()
    expect(ids()).toEqual(['3'])
    await view.get('[data-lead-version="3"]').trigger('click')
    await flushPromises()
    await view.findAll('a').find(link => link.text().includes('返回名单目录'))!.trigger('click')
    await flushPromises()
    expect(ids()).toEqual(['3'])
  } finally { view.unmount() }
})

it('offers only applicable columns for a single-original version', async () => {
  const { view } = await render('/lead-lists?version=1')
  try {
    const toolbar = view.get('[aria-label="名单企业"]').element.closest('.paginated-table-card')!
    toolbar.querySelector<HTMLButtonElement>('button[aria-label="配置列"]')!.click()
    await flushPromises()
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.querySelector('[role="checkbox"][aria-label="企业名称"]')).toBeTruthy()
    expect(dialog.querySelector('[role="checkbox"][aria-label="来源原件"]')).toBeNull()
  } finally { view.unmount() }
})

it('expands all active sort levels without changing the sorted catalog', async () => {
  const { view, ids } = await render('/lead-lists?catalogSort=channel:asc,listType:asc,series:desc')
  try {
    const before = ids()
    const expand = view.get('button[aria-label="展开全部 3 级排序"]')
    await expand.trigger('click')
    expect(expand.attributes('aria-expanded')).toBe('true')
    expect(view.get('[aria-label="已应用的排序"]').text()).toContain('3. 名单降序')
    expect(ids()).toEqual(before)
  } finally { view.unmount() }
})
