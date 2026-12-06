import { semanticRouteHandler } from '../../../core/server/utils/core-route'
import { getHeader, getMethod, getQuery, getRouterParam, readBody, setHeader, setResponseStatus } from 'h3'
import { getEventAuthPrincipal, injectNestedRequestStructuredActor, injectStructuredActor } from '../../../core/server/utils/auth-principal'
import { handlePostgresOfficialEvidenceRead } from './official-evidence-read-postgres'
import { usePostgresRosterDb } from './postgres-roster-db'
import { handlePostgresEventCorrectionWrite } from './roster-event-correction-write-postgres'
import type { EventCorrectionAction } from './roster-event-correction-api'
export function eventCorrectionRoute(action: EventCorrectionAction) {
  return semanticRouteHandler(`maintenance.event.${action}`, async event => {
    setHeader(event, 'cache-control', 'no-store')
    let body: unknown
    if (getMethod(event) === 'POST') {
      try { body = await readBody(event) }
      catch { setResponseStatus(event, 400); return { error: { code: 'invalid_request', message: 'Malformed JSON request body' } } }
    }
    const config = useRuntimeConfig(), query = getQuery(event)
    const principal = getEventAuthPrincipal(event)
    const authorized = Boolean(principal)
    const headers = { authorization: getHeader(event, 'authorization'), 'x-api-token': getHeader(event, 'x-api-token') }
    const injectedBody = action === 'preflight'
      ? injectStructuredActor(body, principal)
      : action === 'commit'
        ? injectNestedRequestStructuredActor(body, principal)
        : body
    const input = { action, method: getMethod(event), id: getRouterParam(event, 'id'), query, body: injectedBody, headers }
    const output = action === 'preflight' || action === 'commit'
      ? await handlePostgresEventCorrectionWrite(action, { ...input, apiToken: config.apiToken, authorized })
      : await handlePostgresOfficialEvidenceRead({ ...input, kind: 'event', action }, { db: usePostgresRosterDb(), apiToken: config.apiToken, authorized })
    setResponseStatus(event, output.status)
    return output.body
  })
}
