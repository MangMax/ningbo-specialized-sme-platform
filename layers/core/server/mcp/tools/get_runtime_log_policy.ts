import { defineApplicationMcpTool } from '../../utils/define-application-mcp-tool'
import { loggingMcpResult } from '../../utils/logging-mcp'
export default defineApplicationMcpTool({ name: 'get_runtime_log_policy', description: '受保护日志保留策略、容量与drop/不可用计数；需管理员会话或 mcp+logs:read 密钥。等价GET /api/logs/policy。', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, handler: event => loggingMcpResult('policy', {}, event) })
