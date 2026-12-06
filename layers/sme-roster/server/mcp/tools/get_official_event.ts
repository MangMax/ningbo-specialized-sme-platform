import { z } from 'zod'
import { dispatchPostgresOfficialEvidenceMcp } from '../../utils/official-evidence-read-postgres'
import { eventReadShape } from '../../utils/official-evidence-read'
import { getEventAuthPrincipal } from '../../../../core/server/utils/auth-principal'
import { authorizeMcpToolCall } from '../../../../core/server/utils/mcp-authorization'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'

export default defineApplicationMcpTool({
  name: 'get_official_event',
  title: '读取正式事件与版本出处',
  description: '等价 GET /api/roster/events/:id。精确读取 event、record、原 evidence、文件哈希与现有生命周期；默认视图与 official=latest 均需管理员 MCP business:read 权限；逐出处latest按afterEvidenceId分页20/50，maxBytes16384/65536；旧无sidecar明确unknown，不嵌套修订。',
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object(eventReadShape),
  handler: async (input, event) => {
    const principal = getEventAuthPrincipal(event as { context?: Record<string, unknown> })
    const authorized = authorizeMcpToolCall(principal ?? { type: 'anonymous' }, 'get_official_event', input).ok
    const result = await dispatchPostgresOfficialEvidenceMcp('event', 'get', input, authorized)
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
  },
})
