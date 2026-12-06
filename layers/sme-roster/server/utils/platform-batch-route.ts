import { handlePlatformBatchRequest } from './platform-batch-http'
import { requestLogContext } from '../../../core/lib/logging'
import { getEventAuthPrincipal } from '../../../core/server/utils/auth-principal'
export function createPlatformBatchRoute(action: 'submit' | 'status' | 'item' | 'retry') {
  return defineEventHandler(async event => {
    setHeader(event, 'cache-control', 'no-store')
    const { filesDir } = useRuntimeConfig()
    const principal = getEventAuthPrincipal(event)
    const result = await handlePlatformBatchRequest(action, {
      body: action === 'submit' || action === 'retry' ? await readBody(event).catch(() => null) : undefined,
      batchId: getRouterParam(event, 'batchId'), itemId: getRouterParam(event, 'itemId'),
    }, { principal, filesDir, logContext: requestLogContext(event) })
    setResponseStatus(event, result.status)
    for (const [name, value] of Object.entries(result.headers)) setHeader(event, name, value)
    return result.body
  })
}
