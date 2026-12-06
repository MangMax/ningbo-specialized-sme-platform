import { z } from 'zod'
import { requestLogContext } from '../../../lib/logging'
import { defineApplicationMcpTool } from '../../utils/define-application-mcp-tool'
import { mcpTextActor } from '../../utils/mcp-authorization'
import { maintainFileForAgent } from '../../utils/file-maintenance-agent'
import { fileRefShape } from '../../utils/file-agent-reference'
import { fileMaintenanceControlShape } from '../../utils/file-maintenance-contract'
export default defineApplicationMcpTool({
  name: 'restore_file', title: '恢复已移出的文件',
  description: '复用 POST /api/files/:id/restore，核验库内原文件存在性、字节数、SHA-256 和状态。保留原 ID，不重导正式事件。必须同时提供 expectedRevision/idempotencyKey/actor/basis，并使用管理员 MCP files:write 权限。',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ ...fileRefShape, ...fileMaintenanceControlShape }),
  handler: (input, event) => maintainFileForAgent('restore', { ...input, actor: mcpTextActor(event) }, requestLogContext(event)),
})
