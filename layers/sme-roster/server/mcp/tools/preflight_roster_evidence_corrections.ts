import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { requireMcpEventPrincipal } from '../../../../core/server/utils/mcp-authorization'
import { injectEvidenceCorrectionActors } from '../../utils/roster-import-actor'
import { evidenceCorrectionRequestSchema } from '../../utils/roster-evidence-correction-model'
import { dispatchEvidenceCorrectionMcp } from '../../utils/mcp-roster-evidence-correction'
export default defineApplicationMcpTool({ name: 'preflight_roster_evidence_corrections', title: '预检正式出处精确更正', description: '等价POST /api/roster/evidence/corrections/preflight。先get_roster_evidence取得版本，最多100条；精确证据/事件/所属记录/企业ID、全坐标、actor/basis。只读预检仍需管理员 MCP business:write 权限。', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: evidenceCorrectionRequestSchema.strip(), handler: async (input, event) => dispatchEvidenceCorrectionMcp('preflight', injectEvidenceCorrectionActors(input, requireMcpEventPrincipal(event)), { filesDir: useRuntimeConfig().filesDir, authorized: true }) })
