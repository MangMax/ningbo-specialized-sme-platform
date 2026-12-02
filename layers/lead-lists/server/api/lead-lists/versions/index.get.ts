import { usePostgresDirectoryDb } from '../../../../../../db/postgresql/client'
import { listPostgresLeadVersions } from '../../../utils/postgres-version-reads'

defineRouteMeta({ openAPI: {
  tags: ['线索名单'], summary: '读取线索系列、名单版本和来源字典',
  responses: { 200: { description: '每期一条版本摘要，含原件、行数和关联进度。', content: { 'application/json': { schema: {
    type: 'object', properties: {
      versions: { type: 'array', items: { type: 'object', properties: {
        id: { type: 'integer' }, series: { type: 'string' }, channel: { type: 'string' }, listType: { type: 'string' },
        acquiredOn: { type: 'string', format: 'date' }, sourceCount: { type: 'integer' }, rowCount: { type: 'integer' }, linkedRowCount: { type: 'integer' },
        sources: { type: 'array', items: { type: 'object', properties: {
          id: { type: 'integer' }, fileId: { type: 'integer' }, fileName: { type: 'string' }, filePath: { type: 'string' },
          fileAvailable: { type: 'boolean' }, acquiredOn: { type: 'string', format: 'date' }, sourceLabel: { type: ['string', 'null'] },
          rowCount: { type: 'integer' }, linkedRowCount: { type: 'integer' },
        } } },
      } } },
      channels: { type: 'array', items: { type: 'object', properties: { code: { type: 'string' }, name: { type: 'string' } } } },
      listTypes: { type: 'array', items: { type: 'object', properties: { code: { type: 'string' }, name: { type: 'string' } } } },
    },
  } } } } },
} })

export default defineEventHandler(() => listPostgresLeadVersions(usePostgresDirectoryDb()))
