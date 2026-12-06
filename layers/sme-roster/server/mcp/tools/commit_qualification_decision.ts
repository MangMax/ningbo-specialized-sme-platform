import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { mcpStructuredActor } from '../../../../core/server/utils/mcp-authorization'
import { qualificationCommit102 } from '../../utils/decision-lifecycle/contract'
import { decisionWriteMcp102 } from '../../utils/decision-lifecycle-output'
import { commitPostgresQualification102 } from '../../utils/decision-lifecycle/postgres-writes'
export default defineApplicationMcpTool({ name: 'commit_qualification_decision', title: '迁入资格commit', description: '等价 POST /api/roster/decision-lifecycle/qualification-commit；仅有 currentQualification 的 replace；来源、事实和 head 版本绑定。', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: qualificationCommit102, handler: async (input, event) => decisionWriteMcp102(db => commitPostgresQualification102(db, { ...input, command: { ...input.command, actor: mcpStructuredActor(event) } })) })
