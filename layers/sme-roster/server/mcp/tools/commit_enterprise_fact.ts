import { commitRuntimeEnterpriseFact } from '../../utils/enterprise-facts-runtime'
import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { mcpStructuredActor } from '../../../../core/server/utils/mcp-authorization'
import { enterpriseFactCommitSchema } from '../../utils/enterprise-fact-model'
export default defineApplicationMcpTool({
 name: 'commit_enterprise_fact', title: 'commit enterprise assertions',
 description: 'Equivalent to POST facts/commit. Independent sourced assertions, immutable lifecycle audit; no legacy promotion. Assert/replace starts pending; confirm is explicit; terminal facts cannot revive. Read version, preflight full command, commit {request,planHash}.',
 annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
 inputSchema: z.object({ enterpriseId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), request: enterpriseFactCommitSchema }),
 handler: async ({ enterpriseId, request }, event) => await commitRuntimeEnterpriseFact(enterpriseId, { ...request, request: { ...request.request, actor: mcpStructuredActor(event) } }),
})
