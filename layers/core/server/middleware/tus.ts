import { defineMiddleware, HTTPError } from 'nitro/h3'
import type { ResolveUploadPlacement } from '../../lib/core/file-categories'
import { resolveAuthTrustedOrigins } from '../utils/auth-contract'
import { requireRestAdminPrincipal } from '../utils/auth-principal'
import { linkUnregisteredUpload, requirePostgresFileWrite } from '../utils/file-store-postgres'
import { appLog, requestLogContext, setRequestLogMetadata, type TusLogContext } from '../../lib/logging'
import { httpLogModule } from '../../lib/logging/module'
import { postgresFileCategoryRules } from '../utils/file-category-runtime'
import { TUS_PATH, getTus, withTusObservation, type TusObservation } from '../utils/tus'

const postgresUploadPlacement: ResolveUploadPlacement = metadata => postgresFileCategoryRules.resolveUploadPlacement(metadata)

/**
 * 把 `/api/uploads` 交给 tus `Server` 处理(web 标准入口)。
 *
 * 用**中间件**而非 catch-all 路由:`server/api/uploads/[...id].ts` 这类 catch-all
 * **匹配不到基路径 `/api/uploads` 本身**(只有子路径能匹配),而中间件按前缀判断
 * 一个入口同时覆盖基路径与子路径(见 `.research/tus-research.md` §2.5)。
 *
 * 将 Nitro 的请求流直接交给 `handleWeb`，其余路径放行。
 *
 * 上传不是一次 HTTP:observation 只绑定本次 `handleWeb`,uploadId 来自 tus 回调,
 * 非终态 PATCH 成功不写事件;只有创建、终态完成或请求失败才落一条。
 */
export default defineMiddleware(async (event) => {
  // 精确匹配基路径与子路径:`/api/uploads`、`/api/uploads/<id>`
  // (既覆盖 catch-all 匹配不到的基路径,又不误伤 `/api/uploadsextra` 之类)。
  if (event.path !== TUS_PATH && !event.path.startsWith(`${TUS_PATH}/`)) return
  const method = event.req.method.toUpperCase()
  if (method === 'OPTIONS') {
    const requestOrigin = event.req.headers.get('origin')?.trim()
    const url = new URL(event.req.url)
    const configuredOrigins = String(useRuntimeConfig().tusAllowedOrigins ?? '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
    const allowed = new Set<string>([url.origin, ...configuredOrigins, ...resolveAuthTrustedOrigins()])
    if (requestOrigin && !allowed.has(requestOrigin)) {
      return new Response(JSON.stringify({ error: { code: 'origin_not_allowed', message: 'Origin not allowed' } }), {
        status: 403,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
    }
    const headers: Record<string, string> = {
      'cache-control': 'no-store',
      'tus-resumable': '1.0.0',
      'access-control-allow-methods': 'POST, PATCH, HEAD, DELETE, OPTIONS',
      'access-control-allow-headers': 'authorization, x-api-key, content-type, tus-resumable, upload-length, upload-metadata, upload-offset, upload-concat',
    }
    if (requestOrigin) {
      headers['access-control-allow-origin'] = requestOrigin
      headers['access-control-allow-credentials'] = 'true'
      headers.vary = 'Origin'
    }
    return new Response(null, { status: 204, headers })
  }

  const auth = await requireRestAdminPrincipal(event, {
    permission: 'files:write',
    csrf: method !== 'HEAD',
  })
  if (!auth.ok) {
    return auth.response
  }

  setRequestLogMetadata(event, { module: httpLogModule(TUS_PATH) })
  const logContext = requestLogContext(event)
  const startedAt = Date.now()
  const observation: TusObservation = {}
  let logged = false
  try {
    if (event.method !== 'HEAD' && event.method !== 'OPTIONS') {
      try { requirePostgresFileWrite() }
      catch (error) { throw new HTTPError({ status: 503, message: (error as Error).message }) }
    }
    const { result: response } = await withTusObservation(() =>
      getTus(postgresUploadPlacement, linkUnregisteredUpload).handleWeb(event.req), observation,
    )
    const status = response.status
    // A client disconnect may surface as `Connection: close`; it is an observed
    // request failure, not a claim that already-written bytes were rolled back.
    const aborted = response.headers.get('connection')?.toLowerCase() === 'close'
    const failed = observation.failed === true || aborted || status >= 400
    const tus = tusContext(observation)
    if (failed) {
      const denied = !aborted && status >= 400 && status < 500
      appLog({
        origin: { runtime: 'node', integration: 'tus', capture: 'hook', execution: 'request' }, module: 'core', source: 'file',
        operation: 'file.upload',
        outcome: denied ? 'denied' : 'failure',
        level: denied ? 'warn' : 'error',
        ...(status >= 400 ? { statusCode: status } : {}),
        errorCode: denied ? 'file_upload_rejected' : 'file_upload_failed',
        durationMs: Date.now() - startedAt,
        ...(tus ? { tus: { ...tus, phase: 'request-failed' } } : {}),
      }, logContext)
      logged = true
    } else if (observation.completed === true) {
      // `onUploadFinish` completed its original mkdir/link/rm work before this flag.
      appLog({
        origin: { runtime: 'node', integration: 'tus', capture: 'hook', execution: 'request' }, module: 'core', source: 'file', operation: 'file.upload', outcome: 'success', statusCode: status,
        durationMs: Date.now() - startedAt,
        ...(tus ? { tus: { ...tus, phase: 'completed' } } : {}),
      }, logContext)
      logged = true
    } else if (observation.created === true && event.method === 'POST') {
      // A create response is not a completed upload. Keep the id for later PATCH/retry correlation.
      appLog({
        origin: { runtime: 'node', integration: 'tus', capture: 'hook', execution: 'request' }, module: 'core', source: 'file', operation: 'file.upload', outcome: 'started', statusCode: status,
        durationMs: Date.now() - startedAt,
        ...(tus ? { tus: { ...tus, phase: 'created' } } : {}),
      }, logContext)
      logged = true
    }
    // Successful HEAD/non-final PATCH/OPTIONS/DELETE stay out of semantic logs.
    return response
  } catch (error) {
    if (!logged) {
      const tus = tusContext(observation)
      appLog({
        origin: { runtime: 'node', integration: 'tus', capture: 'hook', execution: 'request' }, module: 'core', source: 'file', operation: 'file.upload', outcome: 'failure', level: 'error',
        errorCode: 'file_upload_failed', durationMs: Date.now() - startedAt,
        ...(tus ? { tus: { ...tus, phase: 'request-failed' } } : {}),
      }, logContext)
    }
    throw error
  }
})

function tusContext(observation: TusObservation): TusLogContext | undefined {
  if (!observation.uploadId) return undefined
  return {
    uploadId: observation.uploadId,
    phase: 'request-failed',
    ...(observation.method ? { method: observation.method as TusLogContext['method'] } : {}),
    ...(observation.size !== undefined ? { size: observation.size } : {}),
    ...(observation.offset !== undefined ? { offset: observation.offset } : {}),
  }
}
