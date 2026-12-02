import { usePostgresDirectoryDb } from '../../../../../db/postgresql/client'
import { getPostgresEnterpriseAlias } from '../../utils/alias-maintenance-postgres'
import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
export default defineApplicationMcpTool({
  name: 'get_enterprise_alias', title: '精确读取企业别名', description: '等价GET /api/roster/enterprises/:id/aliases/:aliasId。精确目标，包括version、原名称与原来源；404不猜归属。',
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ enterpriseId: z.number().int().positive(), aliasId: z.number().int().positive() }),
  handler: async ({ enterpriseId, aliasId }) => {
    const pg = usePostgresDirectoryDb()
    return getPostgresEnterpriseAlias(pg, enterpriseId, aliasId)
  },
})
