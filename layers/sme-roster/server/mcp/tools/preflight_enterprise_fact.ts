import { preflightRuntimeEnterpriseFact } from '../../utils/enterprise-facts-runtime'
import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { mcpStructuredActor } from '../../../../core/server/utils/mcp-authorization'
import { enterpriseFactCommandSchema } from '../../utils/enterprise-fact-model'
export default defineApplicationMcpTool({
 name: 'preflight_enterprise_fact', title: 'preflight enterprise assertions',
 description: 'Equivalent to POST facts/preflight. Independent sourced assertions, immutable lifecycle audit; no legacy promotion. Assert/replace starts pending; confirm is explicit; terminal facts cannot revive. Read version, preflight full command, commit {request,planHash}.',
 annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
 inputSchema: z.object({ enterpriseId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), request: enterpriseFactCommandSchema }),
 handler: async ({ enterpriseId, request }, event) => await preflightRuntimeEnterpriseFact(enterpriseId, { ...request, actor: mcpStructuredActor(event) }),
})
