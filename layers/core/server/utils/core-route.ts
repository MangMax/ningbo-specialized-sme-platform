import { defineEventHandler, getMethod, readBody, setHeader, setResponseStatus, getResponseStatus, type H3Event } from 'h3'
import { requestLogContext } from '../../lib/logging'
import { logSemanticOperation } from './semantic-operation-log'

/** Shared semantic boundary. Callers supply only a static operation name, never a URL or input. */
export function semanticRouteHandler<T>(operation: string, handler: (event: H3Event) => T | Promise<T>) {
  return defineEventHandler(async event => {
    const started = performance.now()
    try {
      const result = await handler(event)
      logSemanticOperation('http', operation, requestLogContext(event), started, result, getResponseStatus(event))
      return result
    } catch (error) {
      const status = error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500
      logSemanticOperation('http', operation, requestLogContext(event), started, error, status, true)
      throw error
    }
  })
}

export interface CoreRequest {
  method: string
  body: unknown
}

export interface CoreResponse {
  status: number
  headers: Record<string, string>
  body: unknown
}

export function createCoreRouteHandler(
  core: (request: CoreRequest, event: H3Event) => CoreResponse | Promise<CoreResponse>,
) {
  return defineEventHandler(async event => {
    const response = await core({
      method: getMethod(event),
      body: await readBody(event).catch(() => null),
    }, event)
    setResponseStatus(event, response.status)
    for (const [name, value] of Object.entries(response.headers)) setHeader(event, name, value)
    return response.body
  })
}
