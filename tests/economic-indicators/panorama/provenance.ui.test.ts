// @vitest-environment jsdom
import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import PanoramaProvenance from '../../../layers/economic-indicators/app/components/PanoramaProvenance.vue'

it('pins the clicked source and distinguishes two adoptions from different cells of the same material', async () => {
  const scope = { enterpriseId: 8, metric: 'revenue' as const, year: 2024, basis: '实绩' }
  const value = { material: '财务报表', unit: '万元', amount: '0', lower: null, upper: null }
  const adoption = { actor: '核对人', reason: '已核实', adoptedAt: '2026-01-01T00:00:00Z' }
  vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({
    values: [{ ...value, id: 12, locator: '表2!C5' }, { ...value, id: 11, locator: '表1!B5' }],
    history: [{ ...adoption, id: 22, valueId: 12, isCurrent: true }, { ...adoption, id: 21, valueId: 11, isCurrent: false }],
  }))
  const view = mount(PanoramaProvenance, { props: { scope, valueId: 11, name: '示例企业' },
    global: { stubs: { DetailDrawer: { template: '<aside><slot /></aside>' } } } })
  try {
    await flushPromises()
    expect(view.get('section').text()).toContain('财务报表 · 表1!B5')
    const history = view.findAll('li')
    expect(history[0]!.text()).toContain('表2!C5')
    expect(history[1]!.text()).toContain('表1!B5')
    await view.get('button').trigger('click')
    expect(view.emitted('refresh')).toHaveLength(1)
  } finally { view.unmount(); vi.unstubAllGlobals() }
})
