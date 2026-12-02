import type { McpTool, ToolAnnotations } from '@nuxtjs/mcp-toolkit/server'
import type { ZodObject } from 'zod'

type ToolDefinition = {
  name: string
  annotations?: ToolAnnotations
  inputSchema: ZodObject
  outputSchema?: ZodObject
  handler: (input: unknown, event?: unknown) => unknown
}

/** Direct domain tests capture the raw callback before framework registration. */
export function defineApplicationMcpTool(definition: ToolDefinition) {
  return {
    ...definition,
    handler: (input: unknown, event: unknown = { req: new Request('http://localhost/mcp'), context: { mcp: {} } }) => definition.handler(input, event),
  }
}

export function capturedTool(tool: McpTool): ReturnType<typeof defineApplicationMcpTool> {
  if (!('handler' in tool)) throw new Error('This test requires a captured tool definition')
  return tool as unknown as ReturnType<typeof defineApplicationMcpTool>
}
