import { usePostgresDirectoryDb } from '../../../../../../db/postgresql/client'
import { readCultivationHistory } from '../../../history'

defineRouteMeta({ openAPI: {
  tags: ['培育与申报'], summary: '按企业查询培育原单、申报年度和历次辅导来源',
  parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'integer', minimum: 1 } }],
  responses: { 200: { description: '培育原单及申报历史，按申报分组列出辅导记录' }, 404: { description: '企业不存在' } },
} })

export default defineEventHandler(async event => {
  const raw = getRouterParam(event, 'id')
  if (!raw || !/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw createError({ statusCode: 400, message: '企业编号无效' })
  }
  const history = await readCultivationHistory(usePostgresDirectoryDb(), Number(raw))
  if (!history) throw createError({ statusCode: 404, message: '未找到企业' })
  return history
})
