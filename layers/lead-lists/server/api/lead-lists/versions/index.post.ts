import { requireApiToken } from '../../../../../core/server/utils/api-guard'
import { registerLeadVersionRequest } from '../../../utils/registration-route'

defineRouteMeta({ openAPI: {
  tags: ['线索名单'], summary: '登记线索名单版本和原行', security: [{ bearerAuth: [] }],
  requestBody: { required: true, content: { 'application/json': { schema: {
    type: 'object', required: ['series', 'channel', 'listType', 'acquiredOn', 'sources'],
    properties: { series: { type: 'string' }, channel: { type: 'string' }, listType: { type: 'string' },
      acquiredOn: { type: 'string', format: 'date' }, sources: { type: 'array', minItems: 1, maxItems: 50, description: '整批最多 5000 行。',
        items: { type: 'object', required: ['fileId', 'rows'], properties: {
        sourceLabel: { type: 'string' }, acquiredOn: { type: 'string', format: 'date' }, fileId: { type: 'integer' }, rows: { type: 'array', minItems: 1, maxItems: 2000,
        items: { type: 'object', required: ['rowNumber', 'name'], properties: { rowNumber: { type: 'integer' }, name: { type: 'string' }, uscc: { type: 'string' }, district: { type: 'string' }, note: { type: 'string' } } } } } } } },
  } } } },
  responses: { 200: { description: '已存在的相同版本' }, 201: { description: '已登记的版本' }, 409: { description: '版本或原件有冲突' } },
} })

export default defineEventHandler(async event => {
  requireApiToken(event)
  return registerLeadVersionRequest(event)
})
