import type { McpToolDefinition, StandardTypedV1 } from '@nuxtjs/mcp-toolkit/server'
import { z } from 'zod'
import { defineApplicationMcpTool } from '../../../core/server/utils/define-application-mcp-tool'
import { importItemsReadShape } from './official-evidence-read'

const selectorFields = {
  batchId: z.number().int().positive().optional(),
  idempotencyKey: z.string().min(1).max(4096).optional(),
}
export const receiptLookupInput = z.object({ ...selectorFields, receiptId: z.number().int().positive().optional() })
export const receiptHistoryInput = z.object({
  ...selectorFields,
  page: z.number().int().min(1).max(1000000).optional(),
  pageSize: z.number().int().min(1).max(50).optional(),
})
export const receiptItemsInput = z.object(importItemsReadShape)

/** Receipt clients consume field errors in result.content. Advertise the same Zod
 * schema and carry its parse error to the tool so the reader receives only valid data. */
export function defineReceiptMcpTool<Input extends z.ZodObject>(
  definition: McpToolDefinition<Input> & { name: string },
) {
  const fields = definition.inputSchema
  type ParsedFields = z.output<Input> | z.ZodError<z.output<Input>>
  const standard = {
    ...fields['~standard'],
    validate(raw: unknown): { value: ParsedFields } {
      const parsed = fields.safeParse(raw)
      return { value: parsed.success ? parsed.data : parsed.error }
    },
  }
  const receiptInput: StandardTypedV1<z.input<Input>, ParsedFields> = { '~standard': standard }
  return defineApplicationMcpTool({
    ...definition,
    inputSchema: receiptInput,
    handler(input, event) {
      if (input instanceof z.ZodError) {
        const details = input.issues.map(issue => `${issue.message} at ${issue.path.join('.')}`).join('\n')
        const text = `MCP error -32602: Input validation error: Invalid arguments for tool ${definition.name}: ${details}`
        return { isError: true, content: [{ type: 'text', text }] }
      }
      return definition.handler(input, event)
    },
  })
}
