/** 需要 MCP token 的工具。用于构造匿名工具清单，并在协议校验前对受限调用返回 HTTP 401。 */
export const MCP_WRITE_TOOLS = [
  'list_runtime_logs',
  'get_runtime_log',
  'get_runtime_log_policy',
  'set_runtime_log_policy',
  'clear_runtime_logs',
  'save_difference_decision',
  'preflight_qualification_decision',
  'commit_qualification_decision',
  'difference_snapshot',
  'maintain_enterprise_alias',
  'save_ocr_result',
  'delete_ocr_result',
  'set_file_category',
  'update_file',
  'remove_file',
  'restore_file',
  'quarantine_file',
  'recover_file',
  'save_parse_result',
  'preflight_file_parse_result',
  'commit_file_parse_result',
  'save_roster_batch',
  'submit_platform_batch',
  'retry_platform_batch',
  'preflight_event_corrections',
  'commit_event_corrections',
  // Protected read-only receipts share the existing credential gate.
  'get_roster_import_receipt',
  'list_roster_import_receipts',
  'list_roster_import_items',
  'patch_enterprise_profile',
  'preflight_title_cycle_disposition',
  'commit_title_cycle_disposition',
  'preflight_enterprise_fact',
  'commit_enterprise_fact',

  'preflight_roster_evidence_corrections',
  'commit_roster_evidence_corrections',
  'get_roster_evidence_correction_batch',
] as const

/** 写入 tool 名(字面量联合)。 */
export type McpWriteTool = (typeof MCP_WRITE_TOOLS)[number]

/** 判据:`name` 是不是写入 tool。 */
export function isMcpWriteTool(name: string): name is McpWriteTool {
  return (MCP_WRITE_TOOLS as readonly string[]).includes(name)
}

/** 一条 JSON-RPC 消息里,本次调用的是不是写入 tool。 */
function writeToolCallOf(message: unknown): McpWriteTool | null {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null
  const m = message as { method?: unknown; params?: unknown }
  if (m.method !== 'tools/call') return null
  if (!m.params || typeof m.params !== 'object') return null
  const name = (m.params as { name?: unknown }).name
  return typeof name === 'string' && isMcpWriteTool(name) ? name : null
}

/** 找到单条或批量请求中的第一个受限调用。工具清单还会在协议处理时限制可调用项。 */
export function writeToolCallIn(body: unknown): McpWriteTool | null {
  if (Array.isArray(body)) {
    for (const message of body) {
      const hit = writeToolCallOf(message)
      if (hit) return hit
    }
    return null
  }
  return writeToolCallOf(body)
}
