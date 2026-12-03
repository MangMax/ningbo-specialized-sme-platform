import { authorizeIndicatorWrite, indicatorInput } from '../../utils/indicator-input'
import { workbookInput, importWorkbook } from '../../utils/indicator-workbook-import'

defineRouteMeta({ openAPI: { tags: ['经济指标'], summary: '预检已登记的 XLSX 原件，凭预检签名提交并取得逐项回执',
  requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['fileId', 'basis'],
    properties: { fileId: { type: 'integer' }, basis: { type: 'string' }, sheet: { type: 'string' }, headerRow: { type: 'integer' },
      nameColumn: { type: 'string' }, usccColumn: { type: 'string' }, columns: { type: 'object', additionalProperties: { type: 'object', properties: { metric: { type: 'string' }, year: { type: 'integer' }, unit: { type: 'string' } } } },
      reviewedNames: { type: 'object', additionalProperties: { type: 'string' } }, identities: { type: 'object', additionalProperties: { type: 'integer' } }, signature: { type: 'string' } } } } } },
  responses: { 200: { description: '预检逐格显示企业、年度、材料和当前采用值；提交返回逐项候选值 ID。' }, 409: { description: '原件或预检内容发生变化。' } },
} })
export default defineEventHandler(async event => {
  authorizeIndicatorWrite(event)
  return importWorkbook(indicatorInput(workbookInput, await readBody(event)), useRuntimeConfig().filesDir)
})
