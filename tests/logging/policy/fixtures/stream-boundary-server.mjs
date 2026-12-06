/** Test-only real h3/Node stream boundary fixture; not a Nuxt route or product hook.
 * HTTP framing uses the original Content-Length. x-fixture-length changes only
 * the handler's observed header, allowing actual bytes > declared bytes without
 * replacing either the production reader or its application/service logic.
 */
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { createApp, toNodeListener, setHeader } from 'h3'
const { createJiti } = createRequire(import.meta.resolve('nuxt/package.json'))('jiti')
const jiti = createJiti(import.meta.url)
const { usePostgresAuthDb } = await jiti.import(resolve('db/postgresql/auth-client.ts'))
const { createStandaloneBetterAuth } = await jiti.import(resolve('layers/core/server/utils/auth-options.ts'))
const { registerFixtureAdmin, SYNTHETIC_ADMIN_EMAIL, SYNTHETIC_ADMIN_PASSWORD } = await jiti.import(resolve('tests/support/admin-auth.ts'))

process.env.NUXT_POSTGRES_AUTH_URL = process.env.NUXT_POSTGRES_DIRECTORY_URL
const authDb = usePostgresAuthDb()
await registerFixtureAdmin(authDb.$client, 'synthetic-field-api')
const auth = createStandaloneBetterAuth({ db: authDb, secret: 'isolated-boundary-auth-secret' })
Reflect.set(globalThis, 'ensureServerAuth', () => auth)
const signedIn = await auth.api.signInEmail({
  body: { email: SYNTHETIC_ADMIN_EMAIL, password: SYNTHETIC_ADMIN_PASSWORD },
  returnHeaders: true,
})
const sessionCookie = signedIn.headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')

const { createLoggingRoute } = await jiti.import(resolve('layers/core/server/utils/logging-route.ts'))
const { closeApplicationLogging } = await jiti.import(resolve('layers/core/lib/logging/index.ts'))
const routes = { patch: createLoggingRoute('setPolicy'), clear: createLoggingRoute('clear') }
const app = createApp().use(async event => {
  const req = event.node.req, on = req.on, off = req.off
  const wrapped = new WeakMap()
  let readers = 0, bytes = 0
  req.on = function (name, listener) {
    if (name === 'data') {
      readers++
      const observe = chunk => { bytes += Buffer.byteLength(chunk); listener(chunk) }
      wrapped.set(listener, observe)
      return on.call(this, name, observe)
    }
    return on.call(this, name, listener)
  }
  req.off = function (name, listener) { return off.call(this, name, name === 'data' ? wrapped.get(listener) ?? listener : listener) }
  if (req.headers['x-fixture-length'] !== undefined) {
    const overridden = req.headers['x-fixture-length'] === 'missing' ? undefined : req.headers['x-fixture-length']
    req.headers['content-length'] = overridden
    if (event.req?.headers) {
      if (overridden === undefined) event.req.headers.delete('content-length')
      else event.req.headers.set('content-length', String(overridden))
    }
  }
  if (!event.req) {
    const webHeaders = new Headers()
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') webHeaders.set(k, v)
      else if (Array.isArray(v)) for (const item of v) webHeaders.append(k, item)
    }
    event.req = {
      method: req.method ?? 'GET',
      url: `http://${req.headers.host ?? '127.0.0.1'}${req.url ?? '/'}`,
      headers: webHeaders,
    }
  }
  if (!event.res) {
    event.res = { headers: new Headers() }
  }
  const result = await routes[event.path === '/clear' ? 'clear' : 'patch'](event)
  if (result instanceof Response) {
    result.headers.set('x-fixture-data-readers', String(readers))
    result.headers.set('x-fixture-read-bytes', String(bytes))
    return result
  }
  setHeader(event, 'x-fixture-data-readers', String(readers))
  setHeader(event, 'x-fixture-read-bytes', String(bytes))
  return result
})
const server = createServer(toNodeListener(app))
server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port, cookie: sessionCookie }))
process.on('SIGTERM', async () => {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  await closeApplicationLogging()
  process.exit(0)
})
