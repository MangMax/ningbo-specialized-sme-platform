import { fileListQuery } from '#core/server/utils/file-list-query'
import { listPostgresFiles, postgresFileWriteEnabled, usePostgresFileDb } from '#core/server/utils/file-store-postgres'
import { rosterFileServerCategory } from '../../modules/sme-roster/files'
import { rosterFileMembership } from '../../utils/roster-file-postgres'

defineRouteMeta({
  openAPI: {
    tags: ['名单文件'],
    summary: '列出优质中小企业名单文件',
    parameters: [
      { name: 'sort', in: 'query', schema: { type: 'string' }, description: '字段:asc 或 字段:desc，多级排序用逗号分隔。' },
      { name: 'q', in: 'query', schema: { type: 'string' }, description: '搜索显示名称或原始文件名。' },
      { name: 'source', in: 'query', schema: { type: 'string' }, description: '来源，多个值以逗号分隔。' },
      { name: 'categoryState', in: 'query', schema: { type: 'string' }, description: '分类状态，多个值以逗号分隔。' },
      { name: 'parseState', in: 'query', schema: { type: 'string' }, description: '解析状态，多个值以逗号分隔。' },
      { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
      { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, default: 50, maximum: 200 } },
    ],
    responses: { 200: { description: '已纳入名录模块且未移出的文件，含名单分类、内容分段、业务引用与 writeEnabled。' } },
  },
})

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const query = getQuery(event)
  const filter = { ...query, includeRemoved: false, ...fileListQuery(query) }
  const postgres = usePostgresFileDb()
  const result = await listPostgresFiles(postgres, filter, { categories: [rosterFileServerCategory], membership: rosterFileMembership })
  return { ...result, writeEnabled: postgresFileWriteEnabled() }
})
