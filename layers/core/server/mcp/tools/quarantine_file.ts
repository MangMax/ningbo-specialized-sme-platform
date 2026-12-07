import { z } from 'zod'
import { defineApplicationMcpTool } from '../../utils/define-application-mcp-tool'
import { mcpTextActor } from '../../utils/mcp-authorization'
import { physicalFileForAgent } from '../../utils/file-physical-agent'
import { fileRefShape } from '../../utils/file-agent-reference'
import { fileMaintenanceControlShape } from '../../utils/file-maintenance-contract'
export default defineApplicationMcpTool({
  name: 'quarantine_file', title: 'quarantine_file', description: '显式隔离原文件；保留原 ID/路径和字节。正式出处引用禁止隔离。必须完整维护封套；同键返回原完成回执。',
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ ...fileRefShape, ...fileMaintenanceControlShape, }),
  handler: (input, event) => physicalFileForAgent('quarantine', { ...input, actor: mcpTextActor(event) }),
})
