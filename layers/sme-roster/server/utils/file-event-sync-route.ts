import { getRouterParam, readBody, setHeader, setResponseStatus } from 'h3'
import { z } from 'zod'
import { formatStructuredAuditActor } from '../../../core/server/utils/auth-contract'
import { getEventAuthPrincipal, injectNestedRequestStructuredActor, injectStructuredActor } from '../../../core/server/utils/auth-principal'
import { syncRequestSchema } from './file-event-sync-model'
import { preflightPostgresFileEventSync, commitPostgresFileEventSync } from './file-event-sync-postgres'
import { usePostgresRosterDb } from './postgres-roster-db'
const business = syncRequestSchema.omit({ actor: true })
const hash = z.string().regex(/^[a-f0-9]{64}$/),
  chunk = z.number().int().min(0).max(29)
export function fileEventSyncRoute(action: 'preflight' | 'commit', browser = false) {
  return defineEventHandler(async (event) => {
    setHeader(event, 'cache-control', 'no-store')
    const config = useRuntimeConfig()
    const principal = getEventAuthPrincipal(event)
    const requestSchema = browser
      ? business.transform(input => ({
          ...input,
          actor: principal
            ? formatStructuredAuditActor(principal)
            : { type: 'agent' as const, id: 'same-origin-file-event-sync-adapter' },
        }))
      : syncRequestSchema
    try {
      const id = Number(getRouterParam(event, 'id'))
      if (!Number.isSafeInteger(id) || id < 1)
        throw Object.assign(new Error('文件ID非法'), {
          statusCode: 400,
          code: 'invalid_request',
        })
      const rawBody = await readBody(event)
      if (Buffer.byteLength(JSON.stringify(rawBody) ?? '') > 16384)
        throw Object.assign(new Error('请求超过16KiB'), {
          statusCode: 413,
          code: 'request_limit',
        })
      const raw = browser
        ? rawBody
        : action === 'preflight'
          ? injectStructuredActor(rawBody, principal)
          : injectNestedRequestStructuredActor(rawBody, principal)
      const schema =
        action === 'preflight'
          ? requestSchema
          : z.strictObject({
              request: requestSchema,
              planHash: hash,
              chunk,
            })
      const parsed = schema.safeParse(raw)
      if (!parsed.success)
        throw Object.assign(new Error('同步请求字段不合法'), {
          statusCode: 400,
          code: 'invalid_request',
        })
      const input = parsed.data,
        request = 'request' in input ? input.request : input
      const pg = usePostgresRosterDb(true)
      return 'request' in input
        ? await commitPostgresFileEventSync(pg,id,request,input.planHash,input.chunk,config.filesDir)
        : await preflightPostgresFileEventSync(pg,id,request,config.filesDir)
    } catch (error) {
      const e = error as {
        statusCode?: number
        code?: string
        message?: string
        progress?: unknown
      }
      setResponseStatus(event, e.statusCode ?? 500)
      return {
        progress: e.progress,
        error: {
          code: e.code ?? (e.statusCode ? 'source_unavailable' : 'transaction_failed'),
          message: e.statusCode ? e.message : '同步失败，本块未提交；可用原请求重试',
        },
      }
    }
  })
}
