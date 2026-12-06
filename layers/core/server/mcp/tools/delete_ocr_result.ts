import { z } from 'zod'
import { requestLogContext } from '../../../lib/logging'
import { defineApplicationMcpTool } from '../../utils/define-application-mcp-tool'
import { fileRefShape } from '../../utils/file-agent-reference'
import { deleteOcrFilePage, requireOcrFileTarget } from '../../utils/ocr-files'
import { ocrPageSchema, ocrExpectedVersionSchema } from '../../utils/ocr-page-lifecycle'

export default defineApplicationMcpTool({
  name: 'delete_ocr_result',
  title: '删除一页 OCR 结果',
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  description: '按 fileId 或 relPath 与必填 page 删除一页派生 OCR。不存在页幂等返回 deleted:0；只删 OCR，不动页图、文件、正式事件或证据。expectedVersion 取读回页版本,不符拒绝为 409;必须提供版本;null 表示预期不存在,缺失返回参数错误。需要管理员 MCP files:write 权限。',
  inputSchema: z.object({ ...fileRefShape, page: ocrPageSchema, expectedVersion: ocrExpectedVersionSchema.nonoptional().describe('必填读回版本;null=预期不存在;不符409,缺失不降级盲删') }),
  handler: async (input, event) => {
    const target = await requireOcrFileTarget(input)
    const { row } = target
    const out = await deleteOcrFilePage(target, input.page, input.expectedVersion, requestLogContext(event))
    if (!out.ok) throw createError({ statusCode: out.statusCode, message: out.message })
    return { file: { id: row.id, relPath: row.relPath, filename: row.filename }, page: input.page, deleted: out.deleted, remaining: out.remaining }
  },
})
