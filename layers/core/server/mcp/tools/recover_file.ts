import { defineApplicationMcpTool } from '../../utils/define-application-mcp-tool'
import { z } from 'zod'
import { mcpTextActor } from '../../utils/mcp-authorization'
import { physicalFileForAgent } from '../../utils/file-physical-agent'
import { fileRefShape } from '../../utils/file-agent-reference'
import { fileMaintenanceControlShape } from '../../utils/file-maintenance-contract'
export default defineApplicationMcpTool({
  name: 'recover_file', title: 'recover_file', description: '按 intentId 从隔离区验证登记 SHA+bytes，恢复同一文件，不覆盖原路径。必须完整维护封套。',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ ...fileRefShape, ...fileMaintenanceControlShape, intentId: z.string().min(1).max(100), }),
  handler: (input, event) => physicalFileForAgent('recover', { ...input, actor: mcpTextActor(event) }),
})
