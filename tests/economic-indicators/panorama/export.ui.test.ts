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
    return Promise.resolve({ total: 0, asOf: 1000, rows: [] })
  })
  const create = vi.fn()
  vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: create }))
  const page = mount(Page, { global: { stubs: { RosterTitleBadge: true } } })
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
