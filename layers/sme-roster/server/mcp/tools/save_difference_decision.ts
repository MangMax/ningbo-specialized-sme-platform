import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { mcpStructuredActor } from '../../../../core/server/utils/mcp-authorization'
import { decisionCommand102, parse102 } from '../../utils/decision-lifecycle/contract'
import { decisionWriteMcp102 } from '../../utils/decision-lifecycle-output'
import { savePostgresDecision102 } from '../../utils/decision-lifecycle/postgres-writes'
export default defineApplicationMcpTool({ name: 'save_difference_decision', title: '追加差异决定', description: '等价 POST /api/roster/decision-lifecycle/commands；显式 actor/basis/ruleVersion/effectiveAt/expectedCurrentId/idempotencyKey；', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: decisionCommand102, handler: async (input, event) => decisionWriteMcp102(db => savePostgresDecision102(db, parse102(decisionCommand102, { ...input, actor: mcpStructuredActor(event) }))) })
