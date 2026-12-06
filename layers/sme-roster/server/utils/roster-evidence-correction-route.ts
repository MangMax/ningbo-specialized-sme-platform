import { semanticRouteHandler } from '../../../core/server/utils/core-route'
import { getHeader, getMethod, getQuery, getRouterParam, readBody, setHeader, setResponseStatus } from 'h3'
import { getEventAuthPrincipal } from '../../../core/server/utils/auth-principal'
import { injectEvidenceCorrectionActors } from './roster-import-actor'
import { handlePostgresOfficialEvidenceRead } from './official-evidence-read-postgres'
import { usePostgresRosterDb } from './postgres-roster-db'
import { handlePostgresEvidenceCorrectionWrite } from './roster-evidence-correction-write-postgres'
export function evidenceCorrectionRoute(action: 'get' | 'audit' | 'batch' | 'preflight' | 'commit') {
  return semanticRouteHandler(`maintenance.evidence.${action}`, async event => {
    setHeader(event, 'cache-control', 'no-store')
    let body: unknown
    if (getMethod(event) === 'POST') {
      try { body = await readBody(event) } catch {
        setResponseStatus(event, 400)
        return { error: { code: 'invalid_request', message: 'Malformed JSON request body' } }
      }
    }
    const config = useRuntimeConfig()
    const principal = getEventAuthPrincipal(event)
    const authorized = Boolean(principal)
    const headers = { authorization: getHeader(event, 'authorization'), 'x-api-token': getHeader(event, 'x-api-token') }, query = getQuery(event)
    const injectedBody = action === 'preflight'
      ? injectEvidenceCorrectionActors(body, principal)
      : action === 'commit' && body && typeof body === 'object' && 'request' in body
        ? { ...body, request: injectEvidenceCorrectionActors(body.request, principal) }
        : body
    const output = action !== 'preflight' && action !== 'commit'
      ? await handlePostgresOfficialEvidenceRead({ kind: 'evidence', action, method: getMethod(event), headers, query, id: getRouterParam(event, 'id'), key: getRouterParam(event, 'key') }, { db: usePostgresRosterDb(), apiToken: config.apiToken, authorized })
      : await handlePostgresEvidenceCorrectionWrite({ action, method: getMethod(event), body: injectedBody }, { authorized, filesDir: config.filesDir })
    setResponseStatus(event, output.status)
    for (const [name, value] of Object.entries(output.headers)) setHeader(event, name, value)
    return output.body
  })
}
