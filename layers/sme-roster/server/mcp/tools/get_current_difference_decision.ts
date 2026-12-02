import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { decisionScope102 } from '../../utils/decision-lifecycle/contract'
import { currentPostgresDecisions102 } from '../../utils/decision-lifecycle/postgres-reads'
import { decisionReadMcp102 } from '../../utils/decision-lifecycle-output'
export default defineApplicationMcpTool({ name: 'get_current_difference_decision', title: '读取当前差异决定', description: '按企业称号方向精确读当前决定及用于下次命令的 versionId；撤回后 current=null，versionId 仍指撤回版本。', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: decisionScope102, handler: async input => decisionReadMcp102(async tx => (await currentPostgresDecisions102(tx, [input]))[0]!) })
