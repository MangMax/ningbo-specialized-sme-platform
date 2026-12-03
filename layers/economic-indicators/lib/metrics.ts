export const metrics = ['revenue', 'mainRevenue', 'rdExpense', 'rdStaff', 'assets', 'rdRatio'] as const
export type Metric = typeof metrics[number]
export const metricLabels: Record<Metric, string> = {
  revenue: '营业收入', mainRevenue: '主营业务收入', rdExpense: '研发费用',
  rdStaff: '研发人员数', assets: '资产总额', rdRatio: '研发费用占营收比重',
}
export const currencyScales: Record<string, number> = { 元: 0, 万元: 4, 亿元: 8 }
export const unitsFor = (metric: Metric) => metric === 'rdStaff' ? ['人'] : metric === 'rdRatio' ? ['%'] : Object.keys(currencyScales)
export const ratioFormula = '研发费用 ÷ 营业收入 × 100%'
