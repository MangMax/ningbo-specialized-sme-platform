// @vitest-environment jsdom
import { openTableFilters } from '../../support/table-filter-dialog'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import Page from '../../../layers/sme-roster/app/pages/platform-queries.vue'
const wrappers: ReturnType<typeof mount>[] = []
afterEach(() => { wrappers.splice(0).forEach(w => w.unmount()); vi.unstubAllGlobals() })
const summary = (key: string, id = 7) => ({ total: 1, page: 1, pageSize: 50, counts: { partial: 1 }, rows: [{ relationsIncluded: false, query: { id, queryKey: key, interface: 'recognized_list', status: 'partial', rdjb: '2', queriedAt: '2026-10-21', createdAt: '2026-10-21', relationCount: 1 }, relations: [] }] })
it('starts with filtered summary only, preserves unknown fields and rejects late responses from another scope', async () => {
  const route = reactive({ query: { enterpriseId: '42', queryKey: 'old' } })
  vi.stubGlobal('useRoute', () => route)
  let old: (value: unknown) => void = () => {}
  const fetch = vi.fn().mockImplementationOnce(() => new Promise(resolve => { old = resolve })).mockResolvedValueOnce(summary('new', 8))
  vi.stubGlobal('$fetch', fetch)
  const w = mount(Page, { global: { stubs: { NuxtLink: { template: '<a><slot /></a>' }, PageHeader: { template: '<header><slot /></header>' } } } }); wrappers.push(w)
  expect(fetch.mock.calls[0]![1].query).toMatchObject({ view: 'summary', enterpriseId: '42', queryKey: 'old', page: 1 })
  route.query.queryKey = 'new'; await flushPromises()
  expect(w.text()).toContain('new')
  expect(w.text()).toContain('查看查询记录')
  expect(w.text()).not.toContain('这条查询没有关系记录')
  old(summary('old')); await flushPromises()
  expect(w.text()).not.toContain('old')
  expect(fetch).toHaveBeenCalledTimes(2)
})
it('retains the successful source page after a later page fails and retries only that target', async () => {
  vi.stubGlobal('useRoute', () => reactive({ query: {} }))
  const fetch = vi.fn().mockResolvedValueOnce({ ...summary('retained'), total: 51 }).mockRejectedValueOnce(new Error('[GET] "/api/platform/queries?page=2": 503 Service Unavailable')).mockResolvedValueOnce({ ...summary('second', 8), page: 2, total: 51 })
  vi.stubGlobal('$fetch', fetch)
  const w = mount(Page, { global: { stubs: { NuxtLink: { template: '<a><slot /></a>' }, PageHeader: { template: '<header><slot /></header>' } } } }); wrappers.push(w)
  await flushPromises()
  await w.get('[aria-label="下一页"]').trigger('click'); await flushPromises()
  expect(w.text()).toContain('保留第 1 页结果')
  expect(w.text()).toContain('retained')
  expect(w.text()).not.toContain('/api/platform/')
  expect(w.get('[aria-label="查询历史翻页"]').find('[data-testid=table-retry]').exists()).toBe(true)
  await w.get('[data-testid="table-retry"]').trigger('click'); await flushPromises()
  expect(fetch.mock.calls[2]![1].query.page).toBe(2)
  expect(w.text()).toContain('second')
  expect(w.text()).not.toContain('retained')
})
it('links a business_list query card to the local business-process page with its query key', async () => {
  vi.stubGlobal('useRoute', () => reactive({ query: {} }))
  const result = summary('91330211255994457P')
  result.rows[0]!.query.interface = 'business_list'
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(result))
  const w = mount(Page, { global: { stubs: { NuxtLink: { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' }, PageHeader: { template: '<header><slot /></header>' } } } }); wrappers.push(w)
  await flushPromises()
  const link = w.findAll('a').find(anchor => anchor.text() === '本地办理记录')!
  expect(JSON.parse(link.attributes('data-to')!)).toEqual({ path: '/platform-business-processes', query: { q: '91330211255994457P' } })
})

it('requests only the original query ID and links its breadcrumb to the actual catalog', async () => {
  const route = reactive({ query: { queryId: '7' } })
  vi.stubGlobal('useRoute', () => route)
  const fetch = vi.fn().mockResolvedValueOnce(summary('shared-key', 7)).mockResolvedValueOnce(summary('shared-key', 8))
  vi.stubGlobal('$fetch', fetch)
  const w = mount(Page, { global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>' } } } }); wrappers.push(w)
  await flushPromises()
  expect(fetch.mock.calls[0]![1].query).toMatchObject({ queryId: '7', view: 'summary', page: 1 })
  expect(w.findAll('[data-query-id]').map(card => card.attributes('data-query-id'))).toEqual(['7'])
  expect(w.get('nav[aria-label="页面路径"] a').attributes('href')).toBe('/platform-recognized-directory')
  expect(w.get('nav[aria-label="页面路径"] [aria-current="page"]').text()).toBe('平台查询历史')
  expect(w.find('[data-table-pagination]').exists()).toBe(false)
  route.query.queryId = '8'
  await flushPromises()
  expect(fetch.mock.calls[1]![1].query).toMatchObject({ queryId: '8', view: 'summary', page: 1 })
  expect(w.findAll('[data-query-id]').map(card => card.attributes('data-query-id'))).toEqual(['8'])
})

it('sends malformed exact selectors for validation instead of broadening to history', async () => {
  vi.stubGlobal('useRoute', () => reactive({ query: { queryId: ['7', '8'] } }))
  const fetch = vi.fn().mockRejectedValue(new Error('queryId must be a positive integer'))
  vi.stubGlobal('$fetch', fetch)
  const w = mount(Page, { global: { stubs: { NuxtLink: true } } })
  wrappers.push(w)
  await flushPromises()
  expect(fetch.mock.calls[0]![1].query.queryId).toBe('')
  expect(w.text()).toContain('查询编号无效')
  expect(w.find('[data-query-id]').exists()).toBe(false)
})

it.each(['failed', 'not_queried', 'no_record', 'unrecognized-status'])('preserves query status %s without interpreting an unloaded relation array', async status => {
  vi.stubGlobal('useRoute', () => reactive({ query: {} }))
  const result = summary('status')
  result.rows[0]!.query.status = status
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(result))
  const w = mount(Page, { global: { stubs: { NuxtLink: { template: '<a><slot /></a>' }, PageHeader: { template: '<header><slot /></header>' } } } }); wrappers.push(w)
  await flushPromises()
  const expected: Record<string, string> = { failed: '查询失败', not_queried: '未查询', no_record: '无记录' }
  expect(w.text()).toContain(expected[status] ?? status)
  expect(w.text()).toContain('1 条记录')
  expect(w.text()).toContain('查看查询记录')
})

it('filters query summaries by collection interface and status while retaining the selected evidence scope', async () => {
  vi.stubGlobal('useRoute', () => reactive({ query: { enterpriseId: '42' } }))
  const fetch = vi.fn().mockResolvedValue(summary('fixture'))
  vi.stubGlobal('$fetch', fetch)
  const w = mount(Page, { global: { stubs: { NuxtLink: true } } })
  wrappers.push(w)
  await flushPromises()
  await openTableFilters(w)
  const controls = w.findAllComponents({ name: 'PlatformFilterSelect' })
  expect(controls).toHaveLength(2)
  controls[0]!.vm.$emit('update:modelValue', 'apply_list')
  controls[1]!.vm.$emit('update:modelValue', 'partial')
  await flushPromises()
  expect(fetch.mock.lastCall![1].query).toMatchObject({ enterpriseId: '42', interface: 'apply_list', status: 'partial', page: 1, view: 'summary' })
})

it('returns through the source history entry for the breadcrumb and leaves a direct entry link usable', async () => {
  vi.stubGlobal('useRoute', () => reactive({ query: { queryId: '7' } }))
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(summary('name:合成企业')))
  history.replaceState({ back: '/platform-recognized-directory?q=企业' }, '')
  const back = vi.spyOn(history, 'back').mockImplementation(() => {})
  try {
    const w = mount(Page, { global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } })
    wrappers.push(w)
    await flushPromises()
    expect(w.text()).toContain('合成企业')
    expect(w.text()).not.toContain('name:')
    await w.get('nav a').trigger('click')
    expect(back).toHaveBeenCalledTimes(1)
    history.replaceState({}, '')
    expect(w.get('nav a').attributes('href')).toBe('/platform-recognized-directory')
  } finally { back.mockRestore(); history.replaceState({}, '') }
})
