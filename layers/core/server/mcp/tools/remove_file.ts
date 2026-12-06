import { z } from 'zod'
import { requestLogContext } from '../../../lib/logging'
import { defineApplicationMcpTool } from '../../utils/define-application-mcp-tool'
import { mcpTextActor } from '../../utils/mcp-authorization'
import { maintainFileForAgent } from '../../utils/file-maintenance-agent'
import { fileRefShape } from '../../utils/file-agent-reference'
import { fileMaintenanceControlShape } from '../../utils/file-maintenance-contract'
export default defineApplicationMcpTool({
  name: 'remove_file', title: '移出文件库',
  description: '只做软移出，保留磁盘字节、稳定 ID 和正式出处。没有磁盘删除能力。必须同时提供 expectedRevision/idempotencyKey/actor/basis，并使用管理员 MCP files:write 权限。',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ ...fileRefShape, ...fileMaintenanceControlShape }),
  handler: (input, event) => maintainFileForAgent('remove', { ...input, actor: mcpTextActor(event) }, requestLogContext(event)),
})
