import { dispatchPostgresOfficialEvidenceMcp } from '../../utils/official-evidence-read-postgres'
import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
export default defineApplicationMcpTool({ name: 'get_roster_evidence_correction_batch', title: '恢复出处更正回执', description: '等价GET /api/roster/evidence/corrections/batches/:key。按幂等键精确恢复，需管理员 MCP business:read 权限。', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: z.object({ idempotencyKey: z.string().trim().min(1).max(200) }), handler: async input => await dispatchPostgresOfficialEvidenceMcp('evidence', 'batch', input, true) })
