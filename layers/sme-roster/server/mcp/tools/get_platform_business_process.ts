import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { readPlatformArchiveDetail } from '../../utils/platform-archive-read'

export default defineApplicationMcpTool({
  name: 'get_platform_business_process',
  title: '读取单条关联办理记录的当前业务内容及采集证据',
  description:
    "等价 GET /api/platform/business-processes/{recordId}。返回关联办理的当前业务内容和当次采集摘要。",

  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ recordId: z.number().int().positive() }),
  handler: async input => {
    const result = await readPlatformArchiveDetail('business-processes', input.recordId)
    return { structuredContent: { ...result }, content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
  },
})
