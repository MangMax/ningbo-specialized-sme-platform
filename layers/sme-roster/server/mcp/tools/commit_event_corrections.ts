import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { mcpStructuredActor } from '../../../../core/server/utils/mcp-authorization'
import { eventCorrectionRequestSchema } from '../../utils/roster-event-correction-model'
import { dispatchPostgresEventCorrectionMcp } from '../../utils/mcp-event-correction-runtime'
export default defineApplicationMcpTool({ name: 'commit_event_corrections', title: '原子提交正式事件更正', description: '等价 POST /api/roster/events/corrections/commit。传原 request 与 planHash；保留稳定 ID/全部出处，追加审计，更正后相关对应需重核。', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: z.object({ request: eventCorrectionRequestSchema, planHash: z.string().regex(/^[a-f0-9]{64}$/) }), handler: async (args, event) => await dispatchPostgresEventCorrectionMcp('commit', { ...args, request: { ...args.request, actor: mcpStructuredActor(event) } }) })
