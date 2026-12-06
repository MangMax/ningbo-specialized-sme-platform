import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { mcpStructuredActor } from '../../../../core/server/utils/mcp-authorization'
import { eventCorrectionRequestSchema } from '../../utils/roster-event-correction-model'
import { dispatchPostgresEventCorrectionMcp } from '../../utils/mcp-event-correction-runtime'
export default defineApplicationMcpTool({ name: 'preflight_event_corrections', title: '预检正式事件原地更正', description: '等价 POST /api/roster/events/corrections/preflight。稳定事件/记录/企业 ID + expectedRevision；只更正事件字段，保留原出处。需管理员 MCP business:write 权限；先 get_official_event 核验出处与版本。', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: eventCorrectionRequestSchema, handler: async (args, event) => await dispatchPostgresEventCorrectionMcp('preflight', { ...args, actor: mcpStructuredActor(event) }) })
