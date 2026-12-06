import { defineReceiptMcpTool, receiptHistoryInput } from '../../utils/import-receipt-mcp-tool'
import { readRuntimeImportReceipt } from '../../utils/import-receipts-runtime'
import { asyncImportReceiptMcpResult } from '../../utils/import-receipt-model'
export default defineReceiptMcpTool({ name: 'list_roster_import_receipts', title: '分页读取导入回执历史', description: '等价 GET /api/roster/import/receipts/history。batchId 或 idempotencyKey 二选一；稳定按 receiptId 升序分页，pageSize 最大 50；需管理员 MCP business:read 权限。', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: receiptHistoryInput, handler: input => asyncImportReceiptMcpResult(() => readRuntimeImportReceipt('history', input)) })
