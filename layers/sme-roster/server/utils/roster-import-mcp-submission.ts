import { appLog, type LogContext } from '../../../core/lib/logging'
import type { AdminPrincipal } from '../../../core/server/utils/auth-contract'
import { logImportFailure } from './roster-import-logging'
import { asyncImportReceiptMcpResult } from './import-receipt-model'
import { injectRosterImportPayloadActors } from './roster-import-actor'
import { validateNativeImportRequest } from './roster-import-model'
import { runPostgresMixedImport } from './roster-mixed-import-postgres'

/** The two import tools share only submission. Schemas and authorization stay on the tools. */
export function submitRosterImportMcp(action: 'preflight' | 'commit', input: {
  idempotencyKey: string; sourceKind: 'announcement' | 'platform_export' | 'platform_archive' | 'alias_evidence'
  sourceIdentity: string; sourceSha256?: string; payload: Record<string, unknown>
}, context: LogContext, principal?: AdminPrincipal) {
  return asyncImportReceiptMcpResult(async () => {
    const validated = validateNativeImportRequest({
      idempotencyKey: input.idempotencyKey,
      sourceKind: input.sourceKind,
      sourceIdentity: input.sourceIdentity,
      sourceSha256: input.sourceSha256 ?? null,
      payload: injectRosterImportPayloadActors(input.payload, principal),
    })
    if (!validated.ok) {
      appLog({ module: 'sme-roster', source: 'import', operation: `import.submission.${action}`, outcome: 'denied', errorCode: 'invalid_import_request' }, context)
      throw createError({ statusCode: validated.status, message: validated.message })
    }
    try {
      return await runPostgresMixedImport(action, validated.value, useRuntimeConfig().filesDir, context)
    } catch (error) {
      logImportFailure(`import.submission.${action}`, error, context)
      throw error
    }
  })
}
