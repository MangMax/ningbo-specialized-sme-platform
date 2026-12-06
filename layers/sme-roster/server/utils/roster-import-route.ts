import { requestLogContext } from '../../../core/lib/logging'
import { createCoreRouteHandler } from '../../../core/server/utils/core-route'
import { getEventAuthPrincipal } from '../../../core/server/utils/auth-principal'
import { handlePostgresRosterImportRequest, type RosterImportAction } from './roster-import-http'

export function createRosterImportHandler(action: RosterImportAction) {
  return createCoreRouteHandler((request, event) => handlePostgresRosterImportRequest(action, request, {
    authorized: Boolean(getEventAuthPrincipal(event)),
    filesDir: useRuntimeConfig().filesDir,
    logContext: requestLogContext(event),
  }))
}
