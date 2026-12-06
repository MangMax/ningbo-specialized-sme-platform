import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { getEventAuthPrincipal } from '../../../../core/server/utils/auth-principal'
import { jobReopenerFromAdmin } from '../../../../core/server/public'
import { toolResult } from '@nuxtjs/mcp-toolkit/server'
import { platformBatchRetrySchema, platformBatchReceiptShape } from '../../../lib/platform/batch-query'
import { platformBatchRuntime } from '../../utils/platform-batch-runtime'
import { requestLogContext } from '../../../../core/lib/logging'
export default defineApplicationMcpTool({
  name: 'retry_platform_batch', title: '显式补查itemIds指定未完成项/页，保留batchId/itemId和所有已完成行/查询时间',
  description: '显式补查itemIds指定未完成项/页，保留batchId/itemId和所有已完成行/查询时间。需要 MCP jobs:write 权限；重试最多10次执行，凭据在本次提交时重新快照；不自动重试认证失败。',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  inputSchema: platformBatchRetrySchema, outputSchema: z.object(platformBatchReceiptShape),
  handler: async (input, event) => {
    const principal = getEventAuthPrincipal(event)
    const result = await platformBatchRuntime(useRuntimeConfig().filesDir).retry(
      input,
      requestLogContext(event),
      principal ? jobReopenerFromAdmin(principal) : undefined,
    )
    return toolResult({ structuredContent: { ...result }, content: [{ type: 'text' as const, text: JSON.stringify(result) }] })
  },
})
