import { authorizeIndicatorWrite, indicatorInput, materialInput } from '../../utils/indicator-input'
import { recordMaterial } from '../../utils/indicator-store'

defineRouteMeta({ openAPI: {
  tags: ['经济指标'], summary: '按企业、年度和口径登记一份材料中的指定指标',
  requestBody: { required: true, content: { 'application/json': { schema: {
    type: 'object', required: ['enterpriseId', 'year', 'basis', 'material', 'values'],
    properties: { enterpriseId: { type: 'integer' }, year: { type: 'integer' }, basis: { type: 'string' },
      material: { type: 'string' }, values: { type: 'array', minItems: 1, maxItems: 6, items: {
        type: 'object', required: ['metric'], properties: {
          metric: { type: 'string', enum: ['revenue', 'mainRevenue', 'rdExpense', 'rdStaff', 'assets', 'rdRatio'] },
          unit: { type: 'string', enum: ['元', '万元', '亿元', '人', '%'] }, locator: { type: 'string' },
          originalValue: { type: 'string' }, amount: { type: 'string' }, lower: { type: 'string' }, upper: { type: 'string' },
          calculate: { type: 'boolean', description: '仅计算比例时传 true，使用同范围已采用的研发费用、营业收入。其他行须提供单位与位置。' },
        },
      } },
    },
  } } } }, responses: { 201: { description: '一次写入的候选值，保留原采用决定。' } },
} })

export default defineEventHandler(async event => {
  authorizeIndicatorWrite(event)
  const result = await recordMaterial(indicatorInput(materialInput, await readBody(event)))
  setResponseStatus(event, 201)
  return result
})
