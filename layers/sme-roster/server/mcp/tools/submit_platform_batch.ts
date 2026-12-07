import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { getEventAuthPrincipal } from '../../../../core/server/utils/auth-principal'
import { jobInitiatorFromAdmin } from '../../../../core/server/public'
import { toolResult } from '@nuxtjs/mcp-toolkit/server'
import { platformBatchInputSchema, platformBatchReceiptShape } from '../../../lib/platform/batch-query'
import { platformBatchRuntime } from '../../utils/platform-batch-runtime'
import { requestLogContext } from '../../../../core/lib/logging'
export default defineApplicationMcpTool({
  name: 'submit_platform_batch', title: '异步提交平台批次',
  description: '异步提交平台批次。items[{query}]最多50；复用query_platform三来源条件；稳定batchId/itemId。任务保留结构化业务行、分页状态和时间。rawDataVersion 仅用于同步单查。需要 MCP jobs:write 权限，平台 Cookie 由服务端提供。',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  inputSchema: platformBatchInputSchema, outputSchema: z.object(platformBatchReceiptShape),
  handler: async (input, event) => {
    const principal = getEventAuthPrincipal(event)
    const result = await platformBatchRuntime(useRuntimeConfig().filesDir).submit(
      input,
      requestLogContext(event),
      principal ? jobInitiatorFromAdmin(principal) : undefined,
    )
    return toolResult({ structuredContent: { ...result }, content: [{ type: 'text' as const, text: JSON.stringify(result) }] })
  },
})
