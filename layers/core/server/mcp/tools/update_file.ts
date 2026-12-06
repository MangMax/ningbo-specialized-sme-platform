import { requestLogContext } from '../../../lib/logging'
import { z } from 'zod'
import { defineApplicationMcpTool } from '../../utils/define-application-mcp-tool'
import { mcpTextActor } from '../../utils/mcp-authorization'
import { maintainFileForAgent } from '../../utils/file-maintenance-agent'
import { fileRefShape } from '../../utils/file-agent-reference'
import { fileMaintenanceControlShape } from '../../utils/file-maintenance-contract'
export default defineApplicationMcpTool({
  name: 'update_file', title: '维护文件元数据或显示名称',
  description: '复用 PATCH /api/files/:id。patch 白名单 source/kind/year/batch/titleCode 或单独 displayName。显示名不改 ID、路径、字节、OCR 或出处。必须同时提供 expectedRevision/idempotencyKey/actor/basis，并使用管理员 MCP files:write 权限。',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ ...fileRefShape, ...fileMaintenanceControlShape, patch: z.record(z.string(), z.unknown()) }),
  handler: (input, event) => maintainFileForAgent('update', { ...input, actor: mcpTextActor(event) }, requestLogContext(event)),
})
