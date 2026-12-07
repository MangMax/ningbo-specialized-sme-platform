import { mcpPerm, type McpToolPolicy } from '../../../../core/server/utils/mcp-authorization'

/**
 * Authorization policies for all 60 `sme-roster` MCP tools (ADR 2026-12-06 §2.2).
 * Composed with core policies at root `server/mcp-access-policy.ts`.
 */
export const SME_ROSTER_MCP_TOOL_AUTH_POLICIES = {
  // sme-roster: files (2)
  list_file_parts: mcpPerm('files:read'),
  set_file_category: mcpPerm('files:write'),

  // sme-roster: jobs (5, including parameter-branched difference_snapshot)
  get_platform_batch: mcpPerm('jobs:read'),
  get_platform_batch_item: mcpPerm('jobs:read'),
  retry_platform_batch: mcpPerm('jobs:write'),
  submit_platform_batch: mcpPerm('jobs:write'),
  difference_snapshot: {
    kind: 'branched',
    catalogAnyOf: [
      { surface: 'mcp', permission: 'jobs:read' },
      { surface: 'mcp', permission: 'jobs:write' },
    ],
    resolve(args: unknown) {
      const action = args && typeof args === 'object' && !Array.isArray(args)
        ? (args as { action?: unknown }).action
        : undefined
      if (action === 'read') return { surface: 'mcp', permission: 'jobs:read' }
      if (action === 'create' || action === 'retry') return { surface: 'mcp', permission: 'jobs:write' }
      return null
    },
  },

  // sme-roster: business:write (18)
  commit_enterprise_fact: mcpPerm('business:write'),
  commit_event_corrections: mcpPerm('business:write'),
  commit_file_parse_result: mcpPerm('business:write'),
  commit_qualification_decision: mcpPerm('business:write'),
  commit_roster_evidence_corrections: mcpPerm('business:write'),
  commit_title_cycle_disposition: mcpPerm('business:write'),
  maintain_enterprise_alias: mcpPerm('business:write'),
  patch_enterprise_profile: mcpPerm('business:write'),
  preflight_enterprise_fact: mcpPerm('business:write'),
  preflight_event_corrections: mcpPerm('business:write'),
  preflight_file_parse_result: mcpPerm('business:write'),
  preflight_qualification_decision: mcpPerm('business:write'),
  preflight_roster_batch: mcpPerm('business:write'),
  preflight_roster_evidence_corrections: mcpPerm('business:write'),
  preflight_title_cycle_disposition: mcpPerm('business:write'),
  save_difference_decision: mcpPerm('business:write'),
  save_parse_result: mcpPerm('business:write'),
  save_roster_batch: mcpPerm('business:write'),

  // sme-roster: business:read (35)
  get_current_difference_decision: mcpPerm('business:read'),
  get_current_title_cycle_dispositions: mcpPerm('business:read'),
  get_difference_decision: mcpPerm('business:read'),
  get_enterprise_alias: mcpPerm('business:read'),
  get_enterprise_alias_history: mcpPerm('business:read'),
  get_enterprise_detail: mcpPerm('business:read'),
  get_enterprise_facts: mcpPerm('business:read'),
  get_enterprise_profile: mcpPerm('business:read'),
  get_enterprise_profile_history: mcpPerm('business:read'),
  get_event_correction_audit: mcpPerm('business:read'),
  get_file_parse_history: mcpPerm('business:read'),
  get_file_parse_result: mcpPerm('business:read'),
  get_official_event: mcpPerm('business:read'),
  get_platform_business_process: mcpPerm('business:read'),
  get_platform_capabilities: mcpPerm('business:read'),
  get_platform_declaration: mcpPerm('business:read'),
  get_platform_recognized_record: mcpPerm('business:read'),
  get_roster_evidence: mcpPerm('business:read'),
  get_roster_evidence_audit: mcpPerm('business:read'),
  get_roster_evidence_correction_batch: mcpPerm('business:read'),
  get_roster_import_receipt: mcpPerm('business:read'),
  list_current_qualified_enterprises: mcpPerm('business:read'),
  list_difference_decision_history: mcpPerm('business:read'),
  list_differences: mcpPerm('business:read'),
  list_enterprise_aliases: mcpPerm('business:read'),
  list_enterprises: mcpPerm('business:read'),
  list_platform_business_processes: mcpPerm('business:read'),
  list_platform_declarations: mcpPerm('business:read'),
  list_platform_queries: mcpPerm('business:read'),
  list_platform_recognized_directory: mcpPerm('business:read'),
  list_roster_import_items: mcpPerm('business:read'),
  list_roster_import_receipts: mcpPerm('business:read'),
  list_title_cycle_disposition_history: mcpPerm('business:read'),
  query_platform: mcpPerm('business:read'),
  query_records: mcpPerm('business:read'),
} as const satisfies Record<string, McpToolPolicy>
