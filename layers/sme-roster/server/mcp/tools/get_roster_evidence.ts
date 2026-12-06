import { z } from 'zod'
import { dispatchPostgresOfficialEvidenceMcp } from '../../utils/official-evidence-read-postgres'
import { evidenceReadShape } from '../../utils/official-evidence-read'
import { getEventAuthPrincipal } from '../../../../core/server/utils/auth-principal'
import { authorizeMcpToolCall } from '../../../../core/server/utils/mcp-authorization'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'

export default defineApplicationMcpTool({
  name: 'get_roster_evidence',
  title: '按证据ID读取正式出处',
  description: '等价GET /api/roster/evidence/:id。精确坐标、所属事件/记录/企业、文件身份、version和来源跳转；默认视图与 official=latest|history 均需管理员 MCP business:read 权限；逐出处原值/捕获身份/当前owner分离，缺sidecar为unknown；beforeRevision倒序，pageSize20/50，maxBytes16384/65536，脱敏不截原文。',
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: z.object(evidenceReadShape),
  handler: async (input, event) => {
    const principal = getEventAuthPrincipal(event as { context?: Record<string, unknown> })
    const authorized = authorizeMcpToolCall(principal ?? { type: 'anonymous' }, 'get_roster_evidence', input).ok
    const result = await dispatchPostgresOfficialEvidenceMcp('evidence', 'get', input, authorized)
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
  },
})
