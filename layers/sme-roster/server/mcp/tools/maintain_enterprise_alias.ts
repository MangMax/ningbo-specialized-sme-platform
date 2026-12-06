import { usePostgresDirectoryDb } from '../../../../../db/postgresql/client'
import { maintainPostgresEnterpriseAlias } from '../../utils/alias-maintenance-postgres'
import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { mcpTextActor } from '../../../../core/server/utils/mcp-authorization'
import { aliasDecisionInput } from '../../utils/alias-maintenance-model'
export default defineApplicationMcpTool({
  name: 'maintain_enterprise_alias', title: '确认、更正或撤回企业别名',
  description: '等价PATCH /api/roster/enterprises/:id/aliases/:aliasId。必须显式action/expectedVersion/actor/basis/idempotencyKey。correct独占changes，null仅清除note/validFrom/validTo。confirm可恢复withdrawn同ID。源证据/主体校验与导入复用，409冲突无部分写入。withdraw退出有效搜索/匹配但保留历史和原档。需要管理员 MCP business:write 权限。',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ enterpriseId: z.number().int().positive(), aliasId: z.number().int().positive(), ...aliasDecisionInput }),
  handler: async ({ enterpriseId, aliasId, ...input }, event) => {
    const pg = usePostgresDirectoryDb()
    return maintainPostgresEnterpriseAlias(pg, enterpriseId, aliasId, { ...input, actor: mcpTextActor(event) })
  },
})
