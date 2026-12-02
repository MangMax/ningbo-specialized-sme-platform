import { z } from 'zod'
import { dispatchPostgresOfficialEvidenceMcp } from '../../utils/official-evidence-read-postgres'
import { eventReadShape } from '../../utils/official-evidence-read'
import type { McpAuthState } from '../../../../core/server/utils/mcp-auth'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'

export default defineApplicationMcpTool({
  name: 'get_official_event',
  title: '读取正式事件与版本出处',
  description: '等价 GET /api/roster/events/:id。精确读取 event、record、原 evidence、文件哈希与现有生命周期；旧读法公开。可选official=latest需MCP token；逐出处latest按afterEvidenceId分页20/50，maxBytes16384/65536；旧无sidecar明确unknown，不嵌套修订。',
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object(eventReadShape),
  handler: async (input, event) => {
    const authorized = (event.context.mcpAuth as McpAuthState | undefined)?.writeAuthorized === true
    const result = await dispatchPostgresOfficialEvidenceMcp('event', 'get', input, authorized)
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
  },
})
