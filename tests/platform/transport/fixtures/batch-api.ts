import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import * as h3 from 'h3'
import { vi } from 'vitest'
import { fixtureRestAuth } from '../../../support/fixture-rest-auth'

export async function startPlatformBatchApi(filesDir: string, token: string) {
  for (const key of ['defineEventHandler', 'getRouterParam', 'getHeader', 'setHeader', 'readBody', 'setResponseStatus'] as const) {
    vi.stubGlobal(key, h3[key])
  }
  vi.stubGlobal('useRuntimeConfig', () => ({ filesDir }))
  const router = h3.createRouter()
  const root = '/api/platform'
  router.get(root + '/capabilities', (await import('../../../../layers/sme-roster/server/api/platform/capabilities.get')).default)
  router.post(root + '/query', (await import('../../../../layers/sme-roster/server/api/platform/query.post')).default)
  router.post(root + '/batches', (await import('../../../../layers/sme-roster/server/api/platform/batches/index.post')).default)
  router.get(root + '/batches/:batchId', (await import('../../../../layers/sme-roster/server/api/platform/batches/[batchId].get')).default)
  router.get(root + '/batches/:batchId/items/:itemId', (await import('../../../../layers/sme-roster/server/api/platform/batches/[batchId]/items/[itemId].get')).default)
  router.post(root + '/batches/:batchId/retry', (await import('../../../../layers/sme-roster/server/api/platform/batches/[batchId]/retry.post')).default)
  const paths: string[] = []
  const handler = h3.toNodeListener(h3.createApp().use(await fixtureRestAuth(token)).use(router))
  const server = createServer((req, res) => {
    paths.push(new URL(req.url!, 'http://localhost').pathname)
    return handler(req, res)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, paths, close: () => new Promise<void>(resolve => server.close(() => resolve())) }
}
