import type { McpEvent } from '@nuxtjs/mcp-toolkit/server'

/** Buffered MCP calls have separate HTTP disconnect and protocol cancellation signals. */
export function mcpReadSignal(event: McpEvent): AbortSignal {
  const protocol = event.context.mcp.signal
  return protocol ? AbortSignal.any([event.req.signal, protocol]) : event.req.signal
}
