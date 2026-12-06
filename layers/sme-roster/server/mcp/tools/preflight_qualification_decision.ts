import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { mcpStructuredActor } from '../../../../core/server/utils/mcp-authorization'
import { qualificationPreflight102 } from '../../utils/decision-lifecycle/contract'
import { decisionWriteMcp102 } from '../../utils/decision-lifecycle-output'
import { preflightPostgresQualification102 } from '../../utils/decision-lifecycle/postgres-writes'
export default defineApplicationMcpTool({ name: 'preflight_qualification_decision', title: '迁入资格preflight', description: '等价 POST /api/roster/decision-lifecycle/qualification-preflight；仅有 currentQualification 的 replace；来源、事实和 head 版本绑定。', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: qualificationPreflight102, handler: async (input, event) => decisionWriteMcp102(db => preflightPostgresQualification102(db, { ...input, actor: mcpStructuredActor(event) }), false) })
