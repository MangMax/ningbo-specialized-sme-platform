import { z } from 'zod'
import { defineApplicationMcpTool } from '../../utils/define-application-mcp-tool'
import { logFilterSchema, loggingMcpResult } from '../../utils/logging-mcp'
export default defineApplicationMcpTool({ name: 'list_runtime_logs', description: '受保护运行日志摘要；需管理员会话或 mcp+logs:read 密钥。与 GET /api/logs 共用筛选契约。module 接受已登记的模块 id 或 :unlabeled。精确索引筛选，limit≤100，稳定nextCursor，无原始错误正文。', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: z.object({ ...logFilterSchema, limit: z.number().int().min(1).max(100).optional(), sort: z.string().max(100).optional(), cursor: z.string().max(2048).optional() }), handler: (input, event) => loggingMcpResult('list', input, event) })
