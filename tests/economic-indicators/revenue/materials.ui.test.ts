// @vitest-environment jsdom
import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import Materials from '../../../layers/economic-indicators/app/components/EconomicIndicatorMaterials.vue'

it('explains which annual observations are excluded and keeps the physical source behind a disclosure', async () => {
  const scope = { enterpriseId: 1, metric: 'revenue' as const, year: 2025, basis: '年度实绩' }
  const source = { material: 'enterprise_zjtx_summary', locator: 'revenue_scale_thisyear', unit: '万元', metric: 'revenue', basis: '口径待核' }
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ values: [], history: [], observations: [
    { ...source, sourceRowId: 11, attribution: 'current', sourceUscc: '91330200000000000E', originalValue: '0' },
    { ...source, sourceRowId: 12, attribution: 'historical', sourceUscc: '91330200000000001H', originalValue: '888' },
    { ...source, sourceRowId: 13, attribution: 'pending', sourceUscc: '91330200000000003P', originalValue: '999' },
    { ...source, sourceRowId: 14, locator: 'revenue_scale_lastyear', attribution: 'current', sourceUscc: '91330200000000000E', originalValue: null },
  ] }))
  const view = mount(Materials, { props: { scope, name: '示例企业' },
    global: { stubs: { DetailDrawer: { template: '<aside><slot /></aside>' } } } })
  try {
    await flushPromises()
    expect(view.text()).toContain('旧系统企业年度指标')
    const rows = view.findAll('article')
    expect(rows[0]!.text()).toContain('当前码 · 纳入日常统计')
    expect(rows[1]!.text()).toContain('已归并旧码 · 仅供历史查阅，未纳入日常统计')
    expect(rows[2]!.text()).toContain('归属待核 · 未纳入日常统计')
    expect(rows[3]!.text()).toContain('来源已清空，日常统计留空')
    expect(rows[1]!.text()).toContain('91330200000000001H')
    const detail = rows[1]!.get('details')
    expect(detail.element.open).toBe(false)
    expect(detail.text()).toContain('enterprise_zjtx_summary · ID 12 · revenue_scale_thisyear')
  } finally { view.unmount(); vi.unstubAllGlobals() }
})
