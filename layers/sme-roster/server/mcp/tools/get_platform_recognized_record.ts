import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { readPlatformArchiveDetail } from '../../utils/platform-archive-read'

export default defineApplicationMcpTool({
  name: 'get_platform_recognized_record',
  title: '读取单条平台认定目录记录的当前业务内容及采集证据',
  description:
    "等价 GET /api/platform/recognized-directory/{recordId}。返回平台认定目录的当前业务内容和当次采集摘要。",

  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object({ recordId: z.number().int().positive() }),
  handler: async input => {
    const result = await readPlatformArchiveDetail('recognized-directory', input.recordId)
    return { structuredContent: { ...result }, content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
  },
})
