import { z } from 'zod'
import { defineApplicationMcpTool } from '../../utils/define-application-mcp-tool'
import { loggingMcpResult } from '../../utils/logging-mcp'
export default defineApplicationMcpTool({ name: 'get_runtime_log', description: '受保护脱敏运行日志详情；需管理员会话或 mcp+logs:read 密钥。事件UUID精确读取，等价GET /api/logs/{id}。', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: z.object({ id: z.string().uuid() }), handler: (input, event) => loggingMcpResult('detail', input, event) })
