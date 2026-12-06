import type { RequestLogger } from 'evlog'
import type { LogContext } from '../../lib/logging/contract'
import { definePlugin } from 'nitro'
import { getEventContext, isEvent, type HTTPEvent } from 'nitro/h3'
import { appLog, closeApplicationLogging, logActorFromPrincipal, matchedHttpRoute, newLogContext } from '../../lib/logging'

type RequestContext = ReturnType<typeof getEventContext> & {
  applicationLogContext?: LogContext
  applicationLogEnriched?: boolean
  authPrincipal?: unknown
  log?: Pick<RequestLogger, 'set'>
  matchedRoute?: { route?: string; path?: string }
}

function requestContextOf(event: HTTPEvent): RequestContext {
  return getEventContext(event)
}

function enrichRequestLog(event: HTTPEvent) {
  try {
    const requestContext = requestContextOf(event)
    if (!requestContext.log || requestContext.applicationLogEnriched) return
    const context = requestContext.applicationLogContext
    const route = matchedHttpRoute(requestContext)
    const actor = context?.actor ?? logActorFromPrincipal(requestContext.authPrincipal)
    requestContext.log.set({
      ...context,
      ...(route ? { httpRoute: route } : {}),
      ...(context?.module !== undefined ? { applicationLogModule: context.module } : {}),
      ...(actor ? { applicationLogActor: actor } : {}),
    })
    requestContext.applicationLogEnriched = true
  } catch {
    /* Runtime diagnostics must never change the business response. */
  }
}

const authAuditOperations = new Map([
  ['POST /api/auth/sign-in/email', 'auth.sign_in'],
  ['POST /api/auth/sign-out', 'auth.sign_out'],
  ['POST /api/auth/change-password', 'auth.password.change'],
  ['POST /api/auth/revoke-session', 'auth.session.revoke'],
  ['POST /api/auth/revoke-sessions', 'auth.sessions.revoke'],
  ['POST /api/settings/api-keys', 'auth.api_key.create'],
  ['DELETE /api/settings/api-keys/:id', 'auth.api_key.revoke'],
  ['PATCH /api/settings/credentials', 'auth.credentials.update'],
  ['DELETE /api/settings/credentials', 'auth.credentials.delete'],
  ['POST /api/settings/credentials/:key/reveal', 'auth.credentials.reveal'],
])

function auditAuthResponse(event: HTTPEvent, status: number) {
  const context = requestContextOf(event)
  const path = new URL(event.req.url).pathname.replace(/\/$/, '')
  const route = path.startsWith('/api/auth/') ? path : matchedHttpRoute(context)
  const operation = authAuditOperations.get(event.req.method + ' ' + route)
  if (!operation) return
  const actor = context.applicationLogContext?.actor ?? logActorFromPrincipal(context.authPrincipal)
  appLog({
    module: 'core', source: 'auth', operation, actor,
    outcome: status >= 500 ? 'failure' : status >= 400 ? 'denied' : 'success',
    requestId: context.applicationLogContext?.requestId,
    traceId: context.applicationLogContext?.traceId,
  })
}

export default definePlugin(app => {
  app.hooks.hook('request', event => {
    const requestContext = requestContextOf(event)
    const context = newLogContext()
    requestContext.applicationLogContext = context
    requestContext.requestId = context.requestId
    if (context.requestId && isEvent(event)) {
      event.res.headers.set('x-request-id', context.requestId)
      event.res.errHeaders.set('x-request-id', context.requestId)
    }
  })
  app.hooks.hook('response', (response, event) => {
    enrichRequestLog(event)
    auditAuthResponse(event, response.status)
  })
  app.hooks.hook('error', (_error, context) => {
    if (context?.event) enrichRequestLog(context.event)
  })
  app.hooks.hook('close', closeApplicationLogging)
})
