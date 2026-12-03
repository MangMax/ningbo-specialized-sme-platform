// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import Page from '../../../layers/economic-indicators/app/pages/enterprise-panorama.vue'
import PanoramaFilters from '../../../layers/economic-indicators/app/components/PanoramaFilters.vue'

it('clears an empty result from the table body while preserving its annual scope and ordering', async () => {
  vi.stubGlobal('useHead', vi.fn())
  const fetch = vi.fn().mockResolvedValue({ total: 0, uncertain: 0, rows: [] })
  vi.stubGlobal('$fetch', fetch)
  const page = mount(Page, { global: { stubs: { RosterTitleBadge: true } } })
  try {
    page.getComponent(PanoramaFilters).vm.$emit('apply', { year: 2023, basis: '审计', district: '鄞州区', sorts: [{ field: 'name', direction: 'desc' }] })
    await flushPromises()
    expect(page.text().match(/2023 年 · 审计/g)).toHaveLength(1)
    await page.get('[data-slot="empty"] button').trigger('click')
    await flushPromises()
    const request = fetch.mock.lastCall?.[1].query
    expect(request).toMatchObject({ year: 2023, basis: '审计', page: 1, sort: 'name:desc' })
    expect(request.district).toBeUndefined()
    expect(page.get('[data-slot="empty"]').text()).toContain('企业基础库')
  } finally { page.unmount(); vi.unstubAllGlobals() }
})
