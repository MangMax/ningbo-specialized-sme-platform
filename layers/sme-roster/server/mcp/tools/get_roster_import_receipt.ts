import { defineReceiptMcpTool, receiptLookupInput } from '../../utils/import-receipt-mcp-tool'
import { readRuntimeImportReceipt } from '../../utils/import-receipts-runtime'
import { asyncImportReceiptMcpResult } from '../../utils/import-receipt-model'
export default defineReceiptMcpTool({ name: 'get_roster_import_receipt', title: '精确读取导入回执', description: '等价 GET /api/roster/import/receipts。batchId、idempotencyKey 或历史 receiptId 三选一。只读、不重试提交、返回回执状态和摘要；需管理员 MCP business:read 权限。', annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }, inputSchema: receiptLookupInput, handler: input => asyncImportReceiptMcpResult(() => readRuntimeImportReceipt('get', input)) })
