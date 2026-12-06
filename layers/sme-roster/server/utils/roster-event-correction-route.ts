import { semanticRouteHandler } from '../../../core/server/utils/core-route'
import { getMethod, getQuery, getRouterParam, readBody, setHeader, setResponseStatus } from 'h3'
import { getEventAuthPrincipal, injectNestedStructuredActor, injectStructuredActor } from '../../../core/server/utils/auth-principal'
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
    const query = getQuery(event)
    const principal = getEventAuthPrincipal(event)
    const authorized = Boolean(principal)
    const injectedBody = action === 'preflight'
      ? injectStructuredActor(body, principal)
      : action === 'commit'
        ? injectNestedStructuredActor(body, 'request', principal)
        : body
    const input = { action, method: getMethod(event), id: getRouterParam(event, 'id'), query, body: injectedBody }
    const output = action === 'preflight' || action === 'commit'
      ? await handlePostgresEventCorrectionWrite(action, { ...input, authorized })
      : await handlePostgresOfficialEvidenceRead({ ...input, kind: 'event', action }, { db: usePostgresRosterDb(), authorized })
    setResponseStatus(event, output.status)
    return output.body
  })
}
