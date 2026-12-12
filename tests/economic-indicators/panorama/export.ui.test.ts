// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import Page from '../../../layers/economic-indicators/app/pages/enterprise-panorama.vue'
import PanoramaFilters from '../../../layers/economic-indicators/app/components/PanoramaFilters.vue'
import TableColumnSettings from '#core/app/components/TableColumnSettings.vue'
import { panoramaFields } from '../../../layers/economic-indicators/lib/panorama'

it('retains export retry feedback while pending and ignores late downloads and failures after the view changes', async () => {
  vi.stubGlobal('useHead', vi.fn())
  const downloads: PromiseWithResolvers<Blob>[] = []
  vi.stubGlobal('$fetch', (path: string) => {
    if (path.endsWith('panorama-export')) {
      const pending = Promise.withResolvers<Blob>()
      downloads.push(pending)
      return pending.promise
    }
    return Promise.resolve({ total: 0, rows: [] })
  })
  const create = vi.fn()
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: create }))
  const page = mount(Page)
  const download = () => page.findAll('button').find(b => b.text() === '导出全部结果')!.trigger('click')
  try {
    await flushPromises()
    await download()
    downloads[0]!.reject(Error('unavailable'))
    await flushPromises()
    const retry = page.get('[data-testid="table-retry"]')
    expect(retry.text()).toBe('重新导出')
    await retry.trigger('click')
    expect(retry.text()).toBe('正在导出…')
    expect(retry.element).toHaveProperty('disabled', true)
    page.getComponent(TableColumnSettings).vm.$emit('configure', [...panoramaFields], ['district'])
    await flushPromises()
    expect(page.find('[data-testid="table-retry"]').exists()).toBe(false)
    await download()
    downloads[1]!.resolve(new Blob())
    await flushPromises()
    expect(create).not.toHaveBeenCalled()
    expect(page.findAll('button').some(b => b.text() === '正在导出…' && b.element.disabled)).toBe(true)
    page.getComponent(PanoramaFilters).vm.$emit('apply', { year: 2024, basis: '年度实绩', sorts: [] })
    await flushPromises()
    downloads[2]!.reject(Error('previous view'))
    await flushPromises()
    expect(page.find('[data-testid="table-retry"]').exists()).toBe(false)
  } finally {
    page.unmount()
    localStorage.clear()
    vi.unstubAllGlobals()
  }
})

it('retries the daily report with the displayed filters and sort, without pagination or a visible column selection', async () => {
  vi.stubGlobal('useHead', vi.fn())
  const requests: object[] = []
  vi.stubGlobal('$fetch', async (path: string, options: { query: object }) => {
    if (!path.endsWith('panorama-export')) return { total: 0, rows: [] }
    requests.push(options.query)
    throw Object.assign(Error('unavailable'), { statusCode: 422 })
  })
  const page = mount(Page)
  try {
    const filter = { mode: 'all' as const, rules: [{ field: 'name' as const, op: 'contains' as const, value: '甲' }] }
    page.getComponent(PanoramaFilters).vm.$emit('apply', { year: 2025, basis: '年度实绩', filter, sorts: [{ field: 'uscc', direction: 'desc' }] })
    await flushPromises()
    await page.findAll('button').find(b => b.text() === '导出日常统计')!.trigger('click')
    await flushPromises()
    expect(page.text()).toContain('无法完整写入 Excel')
    await page.get('[data-testid="table-retry"]').trigger('click')
    await flushPromises()
    const query = { report: 'daily', year: 2025, basis: '年度实绩', filter: JSON.stringify(filter), sort: 'uscc:desc' }
    expect(requests).toEqual([query, query])
  } finally {
    page.unmount()
    localStorage.clear()
    vi.unstubAllGlobals()
  }
})

it('labels both exports with the retained result until retry applies the new conditions', async () => {
  vi.stubGlobal('useHead', vi.fn())
  let failed = true
  const requests: object[] = []
  vi.stubGlobal('$fetch', async (path: string, { query }: { query: { district?: string } }) => {
    if (path.endsWith('panorama-export')) {
      requests.push(query)
      return new Blob()
    }
    if (failed && query.district === '北仑区') throw Error('offline')
    return { total: 1, rows: [{ id: 1, name: query.district, annual: {} }] }
  })
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:workbook', revokeObjectURL: vi.fn() }))
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const page = mount(Page)
  const apply = async (district: string) => {
    page.getComponent(PanoramaFilters).vm.$emit('apply', { year: 2025, basis: '年度实绩', district, sorts: [] })
    await flushPromises()
  }
  const download = async (label: string) => {
    const button = page.findAll('button').find(b => b.text() === label)
    expect(button, label).toBeDefined()
    await button!.trigger('click')
    await flushPromises()
  }
  try {
    await apply('鄞州区')
    await apply('北仑区')
    expect(page.get('tbody').text()).toContain('鄞州区')
    await download('导出上次成功结果')
    await download('导出上次日常统计')
    failed = false
    await page.get('[data-testid="table-retry"]').trigger('click')
    await flushPromises()
    expect(page.get('tbody').text()).toContain('北仑区')
    await download('导出全部结果')
    await download('导出日常统计')
    expect(requests).toMatchObject([
      { district: '鄞州区', columns: expect.any(String) }, { district: '鄞州区', report: 'daily' },
      { district: '北仑区', columns: expect.any(String) }, { district: '北仑区', report: 'daily' },
    ])
  } finally { page.unmount(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals() }
})
