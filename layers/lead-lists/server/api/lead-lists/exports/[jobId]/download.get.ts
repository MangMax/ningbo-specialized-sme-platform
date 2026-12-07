import { eq } from 'drizzle-orm'
import { usePostgresDirectoryDb } from '../../../../../../../db/postgresql/client'
import { postgresLeadListExport } from '../../../../../../../db/postgresql/lead-tables'
import { isJobId } from '#core/lib/job'
import { getEventAuthPrincipal } from '#core/server/utils/auth-principal'
import { getJob } from '#core/server/public'
import { LEAD_LIST_EXPORT } from '../../../../../lib/export-contract'

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

defineRouteMeta({ openAPI: {
  tags: ['线索名单'], summary: '下载已完成的名单版本 Excel 工作簿', security: [{ bearerAuth: [] }],
  responses: {
    200: { description: 'Excel 工作簿（.xlsx）', content: { [XLSX_MIME]: { schema: { type: 'string', format: 'binary' } } } },
    409: { description: '任务尚未完成' },
  },
} })

export default defineEventHandler(async event => {
  if (!getEventAuthPrincipal(event)) throw createError({ statusCode: 401, message: '需要管理员登录或有效 API 密钥' })
  const id = getRouterParam(event, 'jobId')
  if (!isJobId(id)) throw createError({ statusCode: 400, message: '任务编号有误' })
  const db = usePostgresDirectoryDb()
  const task = (await getJob(db, id))?.row
  if (task?.kind !== LEAD_LIST_EXPORT) throw createError({ statusCode: 404, message: '名单导出任务不存在' })
  if (task.state !== 'done') throw createError({ statusCode: 409, message: '名单导出尚未完成' })
  const [artifact] = await db.select({ versionId: postgresLeadListExport.versionId, content: postgresLeadListExport.content })
    .from(postgresLeadListExport).where(eq(postgresLeadListExport.jobId, id))
  if (!artifact || artifact.versionId !== task.params.versionId) throw createError({ statusCode: 404, message: '名单导出文件不存在' })
  const resultFilename = (task.result as { filename?: unknown } | null)?.filename
  const rawName = typeof resultFilename === 'string' && resultFilename.endsWith('.xlsx')
    ? resultFilename.replace(/[\\/:*?"<>|\r\n]+/g, '-')
    : `lead-list-${artifact.versionId}.xlsx`
  const bytes = Buffer.from(artifact.content, 'base64')
  setHeader(event, 'Content-Type', XLSX_MIME)
  setHeader(event, 'Content-Disposition', `attachment; filename="lead-list-${artifact.versionId}.xlsx"; filename*=UTF-8''${encodeURIComponent(rawName).replaceAll("'", '%27')}`)
  setHeader(event, 'X-Content-Type-Options', 'nosniff')
  setHeader(event, 'Cache-Control', 'private, no-store')
  setHeader(event, 'Content-Length', String(bytes.length))
  return bytes
})
