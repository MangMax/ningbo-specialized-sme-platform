import { createReadStream } from 'node:fs'
import { realpath } from 'node:fs/promises'
import { relative } from 'node:path'
import { usePostgresDirectoryDb } from '../../../../../../../../../db/postgresql/client'
import { verifyRegisteredFileRead } from '#core/server/public'
import { resolveInsideRoot } from '#core/server/utils/file-store-contract'
import { leadListId } from '../../../../../../../lib/contracts'
import { readPostgresLeadVersionSource } from '../../../../../../utils/postgres-versions'

defineRouteMeta({ openAPI: {
  tags: ['线索名单'], summary: '下载名单版本登记的原文件',
  responses: { 200: { description: '已核验的源文件字节' }, 409: { description: '文件身份与登记版本不一致' } },
} })

export default defineEventHandler(async event => {
  const id = leadListId.safeParse(Number(getRouterParam(event, 'id')))
  if (!id.success) throw createError({ statusCode: 400, message: '名单版本编号有误' })
  const sourceId = leadListId.safeParse(Number(getRouterParam(event, 'sourceId')))
  if (!sourceId.success) throw createError({ statusCode: 400, message: '原件编号有误' })
  const source = await readPostgresLeadVersionSource(usePostgresDirectoryDb(), id.data, sourceId.data)
  const root = useRuntimeConfig().filesDir
  const path = resolveInsideRoot(root, source.relPath)
  if (!path) throw createError({ statusCode: 403, message: '原文件位置无效' })
  let actualPath: string
  try {
    const actualRoot = await realpath(root)
    actualPath = await realpath(path)
    if (!resolveInsideRoot(actualRoot, relative(actualRoot, actualPath))) {
      throw createError({ statusCode: 403, message: '原文件位置无效' })
    }
  } catch (error) {
    if ((error as { code?: string }).code === 'ENOENT') throw createError({ statusCode: 404, message: '原文件不存在' })
    throw error
  }
  const { status, registered } = await verifyRegisteredFileRead(root, source)
  if (status !== 'verified' || registered?.fileId !== source.fileId || registered.sha256 !== source.versionSha) {
    throw createError({ statusCode: 409, message: '原文件与版本登记不符' })
  }
  setHeader(event, 'Content-Type', 'application/octet-stream')
  setHeader(event, 'Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(source.filename).replaceAll("'", '%27')}`)
  setHeader(event, 'X-Content-Type-Options', 'nosniff')
  setHeader(event, 'Cache-Control', 'private, no-store')
  setHeader(event, 'Content-Length', String(registered.bytes))
  return sendStream(event, createReadStream(actualPath))
})
