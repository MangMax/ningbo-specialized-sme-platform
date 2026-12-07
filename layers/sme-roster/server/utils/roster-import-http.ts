import type { CoreRequest, CoreResponse } from '../../../core/server/utils/core-route'
import type { AdminPrincipal } from '../../../core/server/utils/auth-contract'
import { injectRosterImportPayloadActors } from './roster-import-actor'
import { hasOfficialFactInput, validateNativeImportRequest } from './roster-import-model'
import { runPostgresMixedImport } from './roster-mixed-import-postgres'
import { ImportReceiptError } from './import-receipt-model'
import { appLog, type LogContext } from '../../../core/lib/logging'
import { logImportFailure } from './roster-import-logging'

export type RosterImportAction = 'preflight' | 'commit' | 'replay'

type ImportContext = { authorized: boolean; principal?: AdminPrincipal; filesDir?: string; logContext?: LogContext }

export async function handlePostgresRosterImportRequest(action: RosterImportAction, request: CoreRequest, deps: ImportContext): Promise<CoreResponse> {
  if (request.method !== 'POST') {
    return json(405, { message: `本端点是 POST：/api/roster/import/${action}` })
  }

  if (!deps.authorized) {
    appLog({ module: 'sme-roster', source: 'import', operation: `import.submission.${action}`, outcome: 'denied', errorCode: 'unauthorized' }, deps.logContext)
    return json(401, { error: { code: 'unauthorized', message: '需管理员授权。' } })
  }

  const validated = validateNativeImportRequest(request.body)
  if (!validated.ok) {
    appLog({ module: 'sme-roster', source: 'import', operation: `import.submission.${action}`, outcome: 'denied', errorCode: 'invalid_import_request' }, deps.logContext)
    return json(validated.status, { message: validated.message })
  }
  const authorizedRequest = deps.principal
    ? { ...validated.value, payload: injectRosterImportPayloadActors(validated.value.payload, deps.principal) }
    : validated.value
  if (action === 'replay' && hasOfficialFactInput(authorizedRequest)) return json(400, { message: 'Replay cannot capture, append or correct official facts' })

  try {
    return json(200, await runPostgresMixedImport(action, authorizedRequest, deps.filesDir, deps.logContext))
  } catch (error) {
    logImportFailure(`import.submission.${action}`, error, deps.logContext)
    if (!(error instanceof ImportReceiptError)) throw error
    return { ...json(error.statusCode, { error: { code: error.code, message: error.message } }), headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }
  }
}

function json(status: number, body: unknown): CoreResponse {
  return { status, headers: { 'content-type': 'application/json; charset=utf-8' }, body }
}
