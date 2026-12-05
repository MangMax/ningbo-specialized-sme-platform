// @vitest-environment jsdom
import { openTableFilters, closeTableFilters } from '../../support/table-filter-dialog'
import { chooseCalendarPeriod } from '../../support/calendar-period'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import { PiniaColada } from '@pinia/colada'
import { createMemoryHistory, createRouter, RouterLink } from 'vue-router'
import Page from '../../../layers/sme-roster/app/pages/current-enterprises.vue'
import { Select } from '../../../layers/core/app/components/ui/select'
import { Calendar } from '../../../layers/core/app/components/ui/calendar'
import { CalendarDate } from '@internationalized/date'
import DatePicker from '../../../layers/core/app/components/DatePicker.vue'

const mounted: ReturnType<typeof mount>[] = []
afterEach(() => { mounted.splice(0).forEach(wrapper => wrapper.unmount()); vi.unstubAllGlobals(); vi.restoreAllMocks() })

const row = {
  enterpriseId: 21, name: '宁波现名企业', uscc: '913302000000000021', district: '鄞州区',
  aliases: ['旧名企业'], publishedNames: ['宁波现名企业'], firstYear: 2019,
  recognition: { precision: 'year', year: 2024 }, matchedValidYears: [2027], matchedMaintenance: [{ year: 2023, batch: 2 }],
  basis: 'event:21555@1 award 2024/6 结论年:2024', reviews: '', publication: '已见本称号宁波公布记录',
  notes: ['已确认迁入宁波；原城市：杭州'], references: ['evidence:1'], group: 'eligible',
  qualificationAssessment: { titles: [{ titleCode: 'specialized_sme', effectiveQualification: { localRuleBasis: ['按有效小巨人资格计入；实际支撑称号：小巨人；evidence:15054；platform-relation:3178 query:2802'] }, evidence: [
    { eventId: 1, eventType: 'award', year: 2021, decidedYear: 2021, batchSeq: 1, reviewOutcome: null },
    { eventId: 2, eventType: 'review', year: 2021, decidedYear: 2024, batchSeq: 1, reviewOutcome: 'passed' },
  ] }] },
}
async function setup(query: Record<string,string> = {}, failOn?: (query: Record<string,string>) => boolean, narrow = false, metadata = true) {
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
    matches: narrow && query === '(max-width: 639px)', media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  } as MediaQueryList))
  const calls: any[] = []
  vi.stubGlobal('$fetch', vi.fn(async (_url: string, init: any) => {
    if (_url === '/api/roster/exports/current/capabilities') return { exports: [] }
    calls.push(init.query)
    if (failOn?.(init.query)) throw new Error('synthetic target failure')
    return { rows: [metadata ? row : { ...row, matchedValidYears: [], matchedMaintenance: [] }], total: 1, uncertainTotal: 0, options: metadata ? { recognitionYears: [2024], validYears: [2027], maintenanceYears: [2023,2025], maintenanceBatchesByYear: { 2023: [2], 2025: [1] } } : { recognitionYears: [], validYears: [], maintenanceYears: [], maintenanceBatchesByYear: {} }, page: 1, pageSize: 25 }
  }))
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/current-enterprises', component: Page }, { path: '/enterprises/:id', component: { template:'<p>企业详情</p>' } }] })
  await router.push({path:'/current-enterprises',query:{titleCode:'specialized_sme',...query}})
  ;(globalThis as any).__routerBridge = {current:router}
  const wrapper = mount(Page, { global: { plugins:[createPinia(),PiniaColada,router], components:{NuxtLink:RouterLink} } })
  mounted.push(wrapper)
  await flushPromises()
  return {wrapper,router,calls}
}

it('shows a concise recognition and review timeline in desktop and mobile rows with details one click away', async () => {
  const {wrapper}=await setup()
  expect(wrapper.get('[data-testid="current-enterprise-card"]').text()).toContain('2021 认定')
  expect(wrapper.get('[data-testid="current-enterprise-card"]').text()).toContain('2024 复核')
  expect(wrapper.get('[data-testid="current-enterprise-card"] a').attributes('href')).toContain('/enterprises/21')
  expect(wrapper.text()).not.toContain('event:21555')
  expect(wrapper.text()).not.toContain('公布名：宁波现名企业')
  expect(wrapper.text()).not.toContain('已确认迁入宁波')
  expect(wrapper.text()).not.toContain('有效年份 2027 年 · 维护记录')
  expect(wrapper.findAll('table tbody tr').some(item => item.text().includes('2021 认定') && item.text().includes('2024 复核'))).toBe(true)
})

it.each([false, true])('retains new-filter source identity and detail return params after the target fails (narrow: %s)', async narrow => {
  const source = {recognitionFrom:'2024-01-01',recognitionTo:'2024-12-31',validYear:'2027',maintenanceYear:'2023',maintenanceBatch:'2',page:'2',pageSize:'1'}
  const {wrapper,router}=await setup(source, query => query.validYear === '2028', narrow)
  await router.replace({path:'/current-enterprises',query:{titleCode:'specialized_sme',recognitionFrom:'2023-01-01',recognitionTo:'2023-12-31',validYear:'2028',maintenanceYear:'2025',maintenanceBatch:'1'}})
  await flushPromises()
  const failure = wrapper.get('[data-testid="table-failure-state"]')
  expect(failure.attributes('aria-live')).toBe('polite')
  expect(failure.attributes('aria-busy')).toBe('false')
  if (narrow) expect(failure.get('summary').text()).toContain('保留第 2 页')
  expect(wrapper.text()).toContain('当前显示：专精特新中小企业；有效企业；认定时间：2024-01-01 至 2024-12-31；有效年份：2027；维护年份：2023 第 2 批')
  expect(wrapper.text()).toContain('请求目标：专精特新中小企业；有效企业；认定时间：2023-01-01 至 2023-12-31；有效年份：2028；维护年份：2025 第 1 批')
  const href=wrapper.get('[data-testid="current-enterprise-card"] a').attributes('href')!
  const back=new URL(href,'http://localhost').searchParams.get('currentBack')!
  expect(Object.fromEntries(new URLSearchParams(back))).toMatchObject({titleCode:'specialized_sme',...source,sort:'id_asc'})
})

it('applies a complete recognition range to the URL, removes its chip, and resets dependent filters', async () => {
  const {wrapper,router,calls}=await setup({validYear:'2027',maintenanceYear:'2023',maintenanceBatch:'2'})
  expect(wrapper.find('input[type="date"]').exists()).toBe(false)
  const dialog = await openTableFilters(wrapper)
  const pickers=wrapper.findAllComponents(DatePicker)
  expect(pickers).toHaveLength(2)
  for (const [index, month, date] of [[0, '1', '2024-01-01'], [1, '12', '2024-12-31']] as const) {
    await pickers[index]!.get('button').trigger('click'); await flushPromises()
    await chooseCalendarPeriod('年份', '2024')
    await chooseCalendarPeriod('月份', month)
    await flushPromises()
    expect(router.currentRoute.value.query.recognitionFrom).toBeUndefined()
    expect(router.currentRoute.value.query.recognitionTo).toBeUndefined()
    expect(calls.at(-1).recognitionFrom).toBeFalsy()
    document.querySelector<HTMLElement>(`[data-value="${date}"]`)!.click()
    await flushPromises()
  }
  await flushPromises()
  const apply=dialog.findAll('button').find(button => button.text()==='应用时间')!
  await apply.trigger('click'); await flushPromises()
  expect(router.currentRoute.value.query).toMatchObject({recognitionFrom:'2024-01-01',recognitionTo:'2024-12-31',validYear:'2027',maintenanceYear:'2023',maintenanceBatch:'2'})
  expect(calls.at(-1)).toMatchObject({recognitionFrom:'2024-01-01',recognitionTo:'2024-12-31',validYear:'2027',maintenanceYear:'2023',maintenanceBatch:'2'})
  await closeTableFilters(dialog)
  const chip=wrapper.get('button[aria-label$="认定时间：2024-01-01 至 2024-12-31"]')
  await chip.trigger('click'); await flushPromises()
  expect(router.currentRoute.value.query.recognitionFrom).toBeUndefined()
  const reset=wrapper.findAll('button').find(button => button.text()==='清除筛选')!
  await reset.trigger('click'); await flushPromises()
  expect(router.currentRoute.value.query).not.toHaveProperty('validYear')
  expect(router.currentRoute.value.query).not.toHaveProperty('maintenanceYear')
  expect(router.currentRoute.value.query).not.toHaveProperty('maintenanceBatch')
})

it('selects a date through the shared calendar popover and emits a date-only value', async () => {
  const wrapper=mount(DatePicker,{props:{id:'pick-date',label:'认定时间起',modelValue:''}})
  mounted.push(wrapper)
  expect(wrapper.find('input[type="date"]').exists()).toBe(false)
  await wrapper.get('#pick-date').trigger('click')
  await flushPromises()
  const calendar=wrapper.findComponent(Calendar)
  expect(calendar.exists()).toBe(true)
  calendar.vm.$emit('update:modelValue',new CalendarDate(2024,2,29))
  expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['2024-02-29'])
})

it('clears the dependent batch when the existing maintenance-year select changes', async () => {
  const {wrapper,router}=await setup({maintenanceYear:'2023',maintenanceBatch:'2'})
  await openTableFilters(wrapper)
  wrapper.findAllComponents(Select).find(select => select.find('[aria-label="按维护年份筛选"]').exists())!.vm.$emit('update:modelValue','2025')
  await flushPromises()
  expect(router.currentRoute.value.query).toMatchObject({maintenanceYear:'2025'})
  expect(router.currentRoute.value.query.maintenanceBatch).toBeUndefined()
})

it('keeps current eligibility distinct from unverified validity and maintenance metadata', async () => {
  const { wrapper } = await setup({}, undefined, false, false)
  expect(wrapper.text()).not.toContain('按本库资格判定查询当前有效企业')
  expect(wrapper.get('[data-testid="current-enterprise-card"]').text()).toContain('2021 认定→2024 复核')
  expect(wrapper.get('[data-testid="current-enterprise-card"]').text()).not.toContain('有效年份未核实 · 维护信息未核实')
  expect(wrapper.text()).not.toContain('返回字段')
  expect(wrapper.text()).not.toContain('有效性：未证实')
})

it('discloses mobile filters, applies date and option URLs, keeps chips on collapse and restores route before reset', async () => {
  const { wrapper, router, calls } = await setup({ sort: 'name_asc' }, undefined, true)
  const advanced = () => wrapper.findAll('button').find(button => button.text() === '筛选')!
  expect(advanced().attributes('aria-expanded')).toBe('false')
  expect(wrapper.find('[aria-label="已选筛选条件"]').exists()).toBe(false)
  expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull()
  expect(wrapper.find('input[placeholder="名称、曾用名或信用代码"]').exists()).toBe(false)
  expect(wrapper.text()).not.toContain('当前显示：专精特新中小企业；有效企业')
  expect(wrapper.text()).not.toContain('排序：稳定企业标识')
  const dialog = await openTableFilters(wrapper)
  expect(advanced().attributes('aria-expanded')).toBe('true')
  expect(dialog.findAll('[aria-label^="按"]').length).toBe(4)
  expect(wrapper.find('[aria-label="排序方式"]').exists()).toBe(false)
  wrapper.findAllComponents(Select).find(select => select.find('[aria-label="按有效年份筛选"]').exists())!.vm.$emit('update:modelValue', '2027')
  await flushPromises()
  wrapper.findAllComponents(Select).find(select => select.find('[aria-label="按维护年份筛选"]').exists())!.vm.$emit('update:modelValue', '2023')
  await flushPromises()
  wrapper.findAllComponents(Select).find(select => select.find('[aria-label="按维护批次筛选"]').exists())!.vm.$emit('update:modelValue', '2')
  await flushPromises()
  const pickers = wrapper.findAllComponents(DatePicker)
  pickers[0]!.vm.$emit('update:modelValue', '2024-01-01')
  pickers[1]!.vm.$emit('update:modelValue', '2024-12-31')
  await flushPromises()
  await dialog.findAll('button').find(button => button.text() === '应用时间')!.trigger('click')
  await flushPromises()
  const selected = { ...router.currentRoute.value.query }
  expect(selected).toMatchObject({ validYear: '2027', maintenanceYear: '2023', maintenanceBatch: '2', sort: 'name_asc', recognitionFrom: '2024-01-01', recognitionTo: '2024-12-31' })
  expect(calls.at(-1)).toMatchObject(selected)
  await closeTableFilters(dialog)
  expect(advanced().attributes('aria-expanded')).toBe('false')
  expect(document.querySelector('[role="dialog"][data-state="open"]')).toBeNull()
  const chips = () => wrapper.get('[aria-label="已选筛选条件"]')
  expect(chips().text()).toContain('有效年份：2027')
  expect(chips().text()).toContain('维护批次：第 2 批')
  expect(router.currentRoute.value.query.sort).toBe('name_asc')
  await chips().get('button[aria-label$="有效年份：2027"]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query.validYear).toBeUndefined()
  await router.push({ path: '/current-enterprises', query: selected }); await flushPromises()
  expect(chips().text()).toContain('有效年份：2027')
  expect(advanced().attributes('aria-expanded')).toBe('false')
  const restored = await openTableFilters(wrapper)
  expect(wrapper.findAllComponents(Select).find(select => select.find('[aria-label="按有效年份筛选"]').exists())!.props('modelValue')).toBe('2027')
  expect(wrapper.findAllComponents(DatePicker)[0]!.props('modelValue')).toBe('2024-01-01')
  await closeTableFilters(restored)
  await wrapper.findAll('button').find(button => button.text() === '清除筛选')!.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ titleCode: 'specialized_sme', sort: 'name_asc' })
  expect(wrapper.find('[aria-label="已选筛选条件"]').exists()).toBe(false)
})

 it.each([false, true])('keeps technical qualification provenance out of list rows (narrow=%s)', async narrow => {
  const { wrapper } = await setup({}, undefined, narrow)
  expect(wrapper.text()).toContain('宁波现名企业')
  expect(wrapper.text()).toContain('2024')
  expect(wrapper.text()).not.toContain('evidence:15054')
  expect(wrapper.text()).not.toContain('platform-relation:3178')
  expect(wrapper.text()).not.toContain('实际支撑称号')
})

it.each([['little_giant', '小巨人', false], ['specialized_sme', '专精特新中小企业', true]] as const)('shows the actual %s supporting timeline for inherited qualification', async (title, label, narrow) => {
  const original = row.qualificationAssessment.titles
  Object.assign(row.qualificationAssessment, { titles: [
    { titleCode: 'innovative_sme', evidence: [], effectiveQualification: { supportingTitle: title } },
    { titleCode: title, evidence: original[0]!.evidence },
  ] })
  try {
    const { wrapper } = await setup({ titleCode: 'innovative_sme' }, undefined, narrow)
    expect(wrapper.text()).toContain(`按有效${label}资格计入`)
    expect(wrapper.text()).toContain('2021 认定')
    expect(wrapper.text()).toContain('2024 复核')
    expect(wrapper.text()).not.toContain('暂无认定与复核记录')
    expect(wrapper.text()).not.toContain('platform-relation:')
  } finally { row.qualificationAssessment.titles = original }
})

it.each([false, true])('hides empty year and batch filters and redundant success descriptions (narrow=%s)', async narrow => {
  const { wrapper } = await setup({}, undefined, narrow, false)
  const dialog = await openTableFilters(wrapper)
  for (const label of ['按有效年份筛选', '按维护年份筛选', '按维护批次筛选']) expect(dialog.find(`[aria-label="${label}"]`).exists()).toBe(false)
  expect(wrapper.text()).not.toContain('按本库资格判定')
  expect(wrapper.text()).not.toContain('当前显示：')
  expect(wrapper.text()).not.toContain('正式认定仅有年份时')
})
it('offers batch filtering only after choosing a year and preserves clearing selected values without options', async () => {
  const { wrapper, router } = await setup()
  const dialog = await openTableFilters(wrapper)
  expect(dialog.find('[aria-label="按维护批次筛选"]').exists()).toBe(false)
  wrapper.findAllComponents(Select).find(select => select.find('[aria-label="按维护年份筛选"]').exists())!.vm.$emit('update:modelValue', '2023')
  await flushPromises()
  expect(dialog.get('[aria-label="按维护批次筛选"]').attributes('disabled')).toBeUndefined()
  await closeTableFilters(dialog)
  const other = await setup({validYear:'2029', maintenanceYear:'2025', maintenanceBatch:'1'}, undefined, false, false)
  const otherDialog = await openTableFilters(other.wrapper)
  for (const label of ['按有效年份筛选', '按维护年份筛选', '按维护批次筛选']) expect(otherDialog.find(`[aria-label="${label}"]`).exists()).toBe(true)
  await closeTableFilters(otherDialog)
  await other.wrapper.findAll('button').find(button => button.text() === '清除筛选')!.trigger('click'); await flushPromises()
  expect(other.router.currentRoute.value.query.validYear).toBeUndefined()
  expect(other.router.currentRoute.value.query.maintenanceYear).toBeUndefined()
  expect(router.currentRoute.value.query.maintenanceYear).toBe('2023')
})
