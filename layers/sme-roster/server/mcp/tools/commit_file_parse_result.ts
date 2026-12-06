import { requestLogContext } from '../../../../core/lib/logging'
import { defineApplicationMcpTool } from '../../../../core/server/utils/define-application-mcp-tool'
import { mcpStructuredActor } from '../../../../core/server/utils/mcp-authorization'
import { usePostgresFileDb } from '../../../../core/server/utils/file-store-postgres'
import { savePostgresParse } from '../../utils/parse-maintenance-postgres'
import { parseCommitMcp310 } from '../../utils/parse-maintenance-contract'
export default defineApplicationMcpTool({
  name: 'commit_file_parse_result', title: '提交冻结输入的名单解析',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  description: '#669 parts支持declarationId和pageRanges;省略范围保留,[]清空,重叠归一;非空必须verifyPhysicalPages预检并原样携physicalSource。read.declarations提供稳定身份与修订,历史回执保留原范围。当前推荐写口:必须带preflight_file_parse_result原inputRef、独立expectedVersion、全部parts、idempotencyKey/actor/reason。禁止缺输入依据后降级旧口。新提交输入变更或输出CAS冲突拒绝并要求重读/重新预检,不换最新OCR;同键同输入先恢复原回执,异载荷409。段/状态/血缘/审计原子提交;保留正式出处页码/人工分节及确认。回执{receiptId,replayed,state},缺失历史血缘unknown。仅改状态走原save_parse_result,保留原输入依据。需管理员 MCP business:write 权限。',
  inputSchema: parseCommitMcp310,
  handler: ({ fileId, ...input }, event) => {
    const pg = usePostgresFileDb()
    const root = useRuntimeConfig().filesDir
    const context = requestLogContext(event)
    return savePostgresParse(pg, fileId, { ...input, actor: mcpStructuredActor(event) }, root, 'commit', context)
  },
})
