// @vitest-environment jsdom
import { openTableFilters, closeTableFilters } from '../../support/table-filter-dialog'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Page from '../../../layers/sme-roster/app/pages/platform-declarations.vue'
import PlatformFilterSelect from '../../../layers/sme-roster/app/components/PlatformFilterSelect.vue'
import TableSortRules from '../../../layers/core/app/components/TableSortRules.vue'
import TableColumnSettings from '../../../layers/core/app/components/TableColumnSettings.vue'
import TablePagination from '../../../layers/core/app/components/TablePagination.vue'
import { Select } from '../../../layers/core/app/components/ui/select'

const row = {
  kind: 'record' as const,
  record: { id: 7, platformKey: 'SQ-2024-1', interface: 'apply_list' as const },
  matchedVersion: { versionId: 12, titleRaw: '2', declareKind: 'apply', declarationYear: 2024, appliedAt: '2024-03-01 09:00:00', status: '终审通过', nameRaw: '甲合成企业', usccRaw: '91330211255994457P', ruleVersion: 'platform-apply-v1' },
  matchedVersionCount: 1,
  versionCount: 1,
  observationCount: 1,
  latestObservationAt: '2026-10-02T00:00:00Z',
  enterpriseIds: [11],
  enterpriseNames: ['甲合成企业'],
  conflicts: [],
}
const response = { view: 'records' as const, rows: [row], total: 1, page: 1, pageSize: 25 }
const stubs = { NuxtLink: { template: '<a><slot /></a>' } }
function mountPage() {
  return mount(Page, { global: { stubs } })
}

describe('申报记录页面', () => {
  type TestFetch = (url: string, options: { query: Record<string, unknown> }) => Promise<unknown>
  let fetch: ReturnType<typeof vi.fn<TestFetch>>
  let optionsFetch: ReturnType<typeof vi.fn<TestFetch>>
  const candidates = {titles:['1','2','3','unknown-title'],declareKinds:['apply','review','update'],years:[2025,2024,2023],statuses:['终审通过','待审核'],batches:['2024-2','2023-2'],districts:['33020000'],validityDates:['2027-12-31']}
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fetch = vi.fn<TestFetch>(async () => response)
    optionsFetch = vi.fn<TestFetch>(async () => candidates)
    vi.stubGlobal('$fetch', (url: string, options: { query: Record<string, unknown> }) => url === '/api/platform/filter-options' ? optionsFetch(url, options) : fetch(url, options))
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('distinguishes missing projection from empty source even with assigned enterprise names', async () => {
    fetch.mockResolvedValueOnce({ ...response, rows: [
      { ...row, matchedVersion: { ...row.matchedVersion, ruleVersion: null, titleRaw: null, status: null, declarationYear: null, businessYear: null, validityDateRaw: null } },
      { ...row, record: { ...row.record, id: 999 }, matchedVersion: { ...row.matchedVersion, titleRaw: null, status: null, declarationYear: null, businessYear: null, validityDateRaw: null } },
    ] })
    const view = mountPage()
    try {
      await flushPromises()
      for (const kind of ['row', 'card']) {
        const items = view.findAll(`[data-record-id][data-testid$="-${kind}"]`)
        expect(items).toHaveLength(2)
        expect(items[0]!.text()).toContain(row.enterpriseNames[0])
        expect(items[0]!.text()).toContain('业务字段未同步')
        expect(items[0]!.text()).not.toContain('原文未提供')
        expect(items[1]!.text()).toContain('原文未提供')
        expect(items[1]!.text()).not.toContain('业务字段未同步')
      }
      expect(fetch.mock.calls.every(([, options]) => !('method' in options))).toBe(true)
    } finally { view.unmount() }
  })

  it('selects actual filter candidates immediately while text search stays debounced', async () => {
    const view = mountPage()
    try {
      await flushPromises()
      expect(optionsFetch).toHaveBeenCalledWith('/api/platform/filter-options', expect.objectContaining({query:{source:'declarations',view:'records'}}))
      const dialog = await openTableFilters(view)
      expect(dialog.findAll('input')).toHaveLength(1)
      await dialog.get('input[aria-label="企业名称或信用代码"]').setValue('甲')
      await dialog.get('input[aria-label="企业名称或信用代码"]').setValue('甲合成')
      expect(fetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(299);expect(fetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1);await flushPromises()
      expect(fetch.mock.calls.at(-1)![1].query.q).toBe('甲合成')
      for(const [label,key,value] of [["称号","titleRaw","2"],["事项","declareKind","review"],["年度","year","2024"],["状态","status","终审通过"]]) {
        view.findAllComponents(PlatformFilterSelect).find(control=>control.props('label')===label)!.vm.$emit('update:modelValue',value)
        await flushPromises()
        expect(fetch.mock.calls.at(-1)![1].query[key!]).toBe(key==='year'?Number(value):value)
      }
      const mode=view.findAllComponents(Select).find(control=>control.find('[aria-label="申报记录视图"]').exists())!
      mode.vm.$emit('update:modelValue','isolated');await flushPromises()
      expect(fetch.mock.calls.at(-1)![1].query.view).toBe('isolated')
      expect(optionsFetch.mock.calls.at(-1)![1].query.view).toBe('isolated')
      view.findComponent(TablePagination).vm.$emit('update:pageSize',50);await flushPromises()
      expect(fetch.mock.calls.at(-1)![1].query).toMatchObject({pageSize:50,page:1})
      expect(view.findAll('button').some(button=>['查询','重置'].includes(button.text().trim()))).toBe(false)
    } finally {view.unmount()}
  })

  it('keeps the displayed order and hidden-column sort after a failed header change until retry succeeds', async () => {
    const view = mountPage()
    try {
      await flushPromises()
      const header = () => view.findAll('th button').find(button => button.text().startsWith('状态'))!
      await header().trigger('click')
      await flushPromises()
      expect(fetch.mock.lastCall![1].query.sort).toBe('status:asc')
      expect(header().element.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
      await view.findAll('button').find(button => button.text().startsWith('排序'))!.trigger('click')
      const panel = view.findComponent(TableSortRules)
      expect(panel.props()).toMatchObject({ modelValue: [{ field: 'status', direction: 'asc' }] })
      fetch.mockRejectedValueOnce(new Error('[GET] /api/platform/declarations?pageSize=25: 503 unavailable'))
      panel.vm.$emit('update:modelValue', [{ field: 'status', direction: 'desc' }, { field: 'declarationYear', direction: 'asc' }])
      await flushPromises()
      expect(view.text()).not.toContain('/api/platform/')
      expect(view.text()).toContain('保留第 1 页结果（记录，1. 状态升序')
      expect(header().element.closest('th')?.getAttribute('aria-sort')).toBe('ascending')
      await view.get('[data-testid=table-retry]').trigger('click')
      await flushPromises()
      expect(fetch.mock.lastCall![1].query.sort).toBe('status:desc,declarationYear:asc')
      expect(header().element.closest('th')?.getAttribute('aria-sort')).toBe('descending')
      const settings = view.findComponent(TableColumnSettings)
      settings.vm.$emit('configure', ['enterprise', 'titleRaw', 'declareKind', 'declarationYear', 'status', 'appliedAt', 'capturedAt'], ['status'])
      await flushPromises()
      expect(header()).toBeUndefined()
      expect(view.get('[aria-label="已应用的排序"]').text()).toContain('1. 状态降序')
    } finally { view.unmount(); localStorage.clear() }
  })

  it('restores the isolated observations and their order when returning from the original query', async () => {
    const observation = { kind: 'observation', relationId: 9, queryId: 4, identityState: 'missing_key' }
    fetch.mockImplementation(async (_path, { query }) => query.view === 'isolated'
      ? { ...response, view: 'isolated', rows: [observation] } : response)
    const linkStub = { props: ['to'], template: '<a href="/platform-queries?queryId=4" @click.prevent><slot /></a>' }
    const view = mount(Page, { global: { stubs: { NuxtLink: linkStub } } })
    try {
      await flushPromises()
      const dialog = await openTableFilters(view)
      view.findAllComponents(Select).find(item => item.find('[aria-label="申报记录视图"]').exists())!.vm.$emit('update:modelValue', 'isolated')
      await flushPromises()
      await closeTableFilters(dialog)
      await view.findAll('th button').find(button => button.text().startsWith('原行'))!.trigger('click')
      await flushPromises()
      await view.get('tr[data-relation-id] a').trigger('click')
    } finally { view.unmount() }
    const returned = mountPage()
    try {
      await flushPromises()
      expect(fetch.mock.lastCall![1].query).toMatchObject({ view: 'isolated', sort: 'relationId:asc' })
      expect(returned.get('tr[data-relation-id]').text()).toContain('查询 #4')
    } finally { returned.unmount(); history.replaceState(null, '') }
  })

  it('clears an unsuccessful search from the empty result and restores records', async () => {
    fetch.mockImplementation(async (_url, { query }) => query.q
      ? { ...response, rows: [], total: 0 } : response)
    const view = mountPage()
    try {
      await flushPromises()
      const dialog = await openTableFilters(view)
      await dialog.get('input[aria-label="企业名称或信用代码"]').setValue('无匹配企业')
      await closeTableFilters(dialog)
      await vi.advanceTimersByTimeAsync(300)
      await flushPromises()
      await view.get('[data-slot="empty"] button').trigger('click')
      await flushPromises()
      expect(fetch.mock.lastCall![1].query.q).toBeUndefined()
      expect(view.find('tr[data-record-id]').exists()).toBe(true)
    } finally { view.unmount() }
  })

  it('shows a distinct empty state without inventing records', async () => {
    fetch.mockResolvedValue({ ...response, rows: [], total: 0 })
    const view = mountPage()
    try {
      await flushPromises()
      expect(view.get('[data-slot="empty-title"]').text()).toBe('没有匹配的申报记录')
      expect(view.text()).toContain('共 0 条记录')
    } finally { view.unmount() }
  })


})
