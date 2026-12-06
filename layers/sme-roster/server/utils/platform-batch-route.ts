import { handlePlatformBatchRequest } from './platform-batch-http'
import { requestLogContext } from '../../../core/lib/logging'
import { getEventAuthPrincipal } from '../../../core/server/utils/auth-principal'
export function createPlatformBatchRoute(action: 'submit' | 'status' | 'item' | 'retry') {
  return defineEventHandler(async event => {
    setHeader(event, 'cache-control', 'no-store')
    const { apiToken, filesDir } = useRuntimeConfig()
    const principal = getEventAuthPrincipal(event)
    const result = await handlePlatformBatchRequest(action, {
      body: action === 'submit' || action === 'retry' ? await readBody(event).catch(() => null) : undefined,
      batchId: getRouterParam(event, 'batchId'), itemId: getRouterParam(event, 'itemId'),
      headers: { authorization: getHeader(event, 'authorization'), 'x-api-token': getHeader(event, 'x-api-token') },
    }, { apiToken, authorized: Boolean(principal), principal, filesDir, logContext: requestLogContext(event) })
    setResponseStatus(event, result.status)
    for (const [name, value] of Object.entries(result.headers)) setHeader(event, name, value)
    return result.body
  })
}
