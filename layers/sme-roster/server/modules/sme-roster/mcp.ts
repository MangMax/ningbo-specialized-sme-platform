import { officialEvidenceRpcError } from '../../utils/official-evidence-read'
import { decisionRpcError102 } from '../../utils/decision-lifecycle-mcp'
import { parseRpcError105 } from '../../utils/parse-maintenance-rpc'
import { admitEnterpriseResponse } from '../../utils/enterprise-read-response'
import { eventCorrectionRpcError } from '../../utils/mcp-event-correction-runtime'
import { platformQueryRpcError } from '../../utils/mcp-platform-query'
import { currentQualifiedRpcError } from '../../utils/current-qualified-filter'
import type { H3Event } from 'h3'

export function validateRosterMcpRequest(body: { method?: string; params?: { name?: string } } | undefined, authorized: boolean, event: H3Event) {
  const official = officialEvidenceRpcError(body, authorized)
  if (official) return official
  const qualified = currentQualifiedRpcError(body)
  if (qualified) return qualified
  const name = body?.params?.name
  if (body?.method === 'tools/call' && name && ['list_enterprises', 'get_enterprise_detail', 'list_current_qualified_enterprises'].includes(name)) {
    admitEnterpriseResponse(event)
  }
  return decisionRpcError102(body) ?? parseRpcError105(body) ?? eventCorrectionRpcError(body) ?? platformQueryRpcError(body)
}
