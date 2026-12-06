import { fileListQuery } from '../utils/file-list-query'

import { listPostgresFiles, postgresFileWriteEnabled, usePostgresFileDb } from '../utils/file-store-postgres'


defineRouteMeta({
  openAPI: {
    tags: ['文件库'],
    summary: '列出平台文件库',
    parameters: [
      { name: 'sort', in: 'query', schema: { type: 'string' }, description: '字段:asc 或 字段:desc，多级排序用逗号分隔。' },
      { name: 'q', in: 'query', schema: { type: 'string' }, description: '搜索显示名称或原始文件名。' },
      { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
      { name: 'pageSize', in: 'query', schema: { type: 'integer', minimum: 1, default: 50, maximum: 200 } },
    ],
    responses: { 200: { description: '已登记且未移出的平台文件，包含分页 rows、total 与 writeEnabled。' } },
  },
})

export default defineEventHandler(async event => {
  setHeader(event, 'cache-control', 'private, no-store')
  const query = fileListQuery(getQuery(event))
  const pg = usePostgresFileDb()
  const result = await listPostgresFiles(pg, query)
  return { ...result, writeEnabled: postgresFileWriteEnabled() }
})
