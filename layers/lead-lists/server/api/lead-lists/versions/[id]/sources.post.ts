import { sameOriginBrowserAccess } from '#core/server/utils/browser-page-access'
import { requireApiToken } from '#core/server/utils/api-guard'
import { appendInput, leadListId } from '../../../../../lib/contracts'
import { appendPostgresLeadSources, usePostgresLeadWriteDb } from '../../../../utils/postgres-versions'

defineRouteMeta({ openAPI: {
  tags: ['线索名单'], summary: '按实收日期追加名单原件与行', security: [{ bearerAuth: [] }, {}],
  description: 'Bearer Token 或 X-Lead-List-Browser: 1 同源页面。每件必填 acquiredOn，整批最多 5000 行。',
  requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['sources'],
    properties: { sources: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'object',
      required: ['fileId', 'acquiredOn', 'rows'], properties: {
        fileId: { type: 'integer' }, sourceLabel: { type: 'string' }, acquiredOn: { type: 'string', format: 'date' },
        rows: { $ref: '#/paths/~1api~1lead-lists~1versions/post/requestBody/content/application~1json/schema/properties/sources/items/properties/rows' },
      } } } } } } } },
  responses: { 200: { description: '版本 id 与各原件的 fileId、id' }, 409: { description: '原件冲突，整批取消' } },
} })

export default defineEventHandler(async event => {
  if (!sameOriginBrowserAccess(event, 'x-lead-list-browser')) requireApiToken(event)
  const id = leadListId.safeParse(Number(getRouterParam(event, 'id')))
  const parsed = appendInput.safeParse(await readBody(event))
  if (!id.success || !parsed.success) throw createError({ statusCode: 400, message: '追加原件资料有误', data: parsed.error?.issues })
  return appendPostgresLeadSources(usePostgresLeadWriteDb(), useRuntimeConfig().filesDir, id.data, parsed.data.sources)
})
