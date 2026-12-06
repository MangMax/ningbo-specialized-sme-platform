import { defineEventHandler, getHeader, getQuery, getRouterParam, setHeader, setResponseStatus, type H3Event } from 'h3'
import { applicationLogs, requestLogContext } from '../../lib/logging'
import { dispatchLogAction, type LogAction } from '../../lib/logging/application'
import { requireRestAdminPrincipal } from './auth-principal'
class LogBodyError extends Error {
  constructor(public statusCode: number, public code: 'log_body_too_large' | 'invalid_log_input') { super(code) }
}
/** h3 1.x readBody/readRawBody accumulate without a size bound. Retain <=4096 raw bytes. */
function readLogBody(event: H3Event): Promise<Record<string, unknown>> {
  const req = event.node?.req
  if (!req) return Promise.reject(new LogBodyError(400, 'invalid_log_input'))
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let bytes = 0, settled = false
    const finish = (error?: LogBodyError, body?: Record<string, unknown>) => {
      if (settled) return
      settled = true
      req.off('data', data); req.off('end', end); req.off('aborted', aborted)
      chunks.length = 0
      if (error) {
        // Return the bounded error before any remaining body arrives. Closing this
        // connection avoids retaining/draining an unbounded rejected upload.
        req.pause(); setHeader(event, 'connection', 'close'); reject(error)
      } else resolve(body!)
    }
    const data = (chunk: Buffer) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > 4096) { finish(new LogBodyError(413, 'log_body_too_large')); return }
      chunks.push(buffer)
    }
    const end = () => {
      try { finish(undefined, JSON.parse(Buffer.concat(chunks).toString('utf8'))) }
      catch { finish(new LogBodyError(400, 'invalid_log_input')) }
    }
    const aborted = () => finish(new LogBodyError(400, 'invalid_log_input'))
    // A rejected/aborted stream can emit error after settlement; absorb it until
    // close without retaining body buffers or allowing an unhandled exception.
    req.on('error', aborted)
    req.once('close', () => { aborted(); req.off('error', aborted) })
    req.on('data', data); req.once('end', end); req.once('aborted', aborted)
  })
}
export function createLoggingRoute(action: LogAction) {
  const isWrite = action === 'setPolicy' || action === 'clear'
  return defineEventHandler(async event => {
    // Check before body parsing/storage acquisition: sensitive reads and writes fail closed.
    const authResult = await requireRestAdminPrincipal(
      event as never,
      isWrite ? { requireSession: true, csrf: true } : { permission: 'logs:read', csrf: false },
    )
    if (!authResult.ok) return authResult.response
    let input: Record<string, unknown> = action === 'detail' ? { id: getRouterParam(event, 'id') } : getQuery(event)
    if (isWrite) {
      const header = getHeader(event, 'content-length')
      const length = typeof header === 'string' && /^[0-9]+$/.test(header) ? Number(header) : NaN
      if (!Number.isInteger(length) || length < 1 || length > 4096) { setResponseStatus(event, 413); setHeader(event, 'cache-control', 'no-store'); return { error: { code: 'log_body_too_large' } } }
      try { input = await readLogBody(event) }
      catch (error) {
        setResponseStatus(event, error instanceof LogBodyError ? error.statusCode : 400)
        setHeader(event, 'cache-control', 'no-store')
        return { error: { code: error instanceof LogBodyError ? error.code : 'invalid_log_input' } }
      }
    }
    const logContext = requestLogContext(event)
    const result = await dispatchLogAction(applicationLogs(), action, input, authResult.principal, {
      surface: 'rest',
      requestId: logContext.requestId,
      traceId: logContext.traceId,
    })
    setResponseStatus(event, result.status)
    for (const [key,value] of Object.entries(result.headers)) setHeader(event, key, value)
    return result.body
  })
}
