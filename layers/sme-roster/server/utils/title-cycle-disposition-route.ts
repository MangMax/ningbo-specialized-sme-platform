import { getQuery, readBody, setHeader, setResponseStatus } from 'h3'
import { semanticRouteHandler } from '../../../core/server/utils/core-route'
import { getEventAuthPrincipal, injectNestedRequestStructuredActor, injectStructuredActor } from '../../../core/server/utils/auth-principal'
import { runtimeDispositionOperation, dispositionFailure, type DispositionAction } from './title-cycle-disposition-protocol'
export function dispositionRoute(action: DispositionAction) {
 return semanticRouteHandler(`maintenance.disposition.${action}`, async event => {
  setHeader(event,'cache-control','no-store')
  try {
   let body: unknown
   if (action === 'current' || action === 'history') {
    const query = getQuery(event)
    body = {...query, enterpriseIds: typeof query.enterpriseIds === 'string' ? query.enterpriseIds.split(',').map(v => /^\d+$/.test(v) ? Number(v) : v) : query.enterpriseIds}
   } else {
    try { body = await readBody(event) } catch { setResponseStatus(event,400); return {error:{code:'invalid_request',message:'Malformed JSON'}} }
    const principal = getEventAuthPrincipal(event)
    body = action === 'preflight'
      ? injectStructuredActor(body, principal)
      : injectNestedRequestStructuredActor(body, principal)
   }
   return await runtimeDispositionOperation(action,body)
  } catch(error) { const failure = dispositionFailure(error); setResponseStatus(event,failure.status); return failure.body }
 })
}
