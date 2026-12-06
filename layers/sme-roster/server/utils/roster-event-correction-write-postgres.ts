import { isDeepStrictEqual } from 'node:util'
import { readApiToken, resolveApiAuth } from '../../../core/server/utils/api-auth'
import { importPostgresReceiptRedactor } from './import-receipt-redaction'
import { sanitizeEvidence } from './evidence-redaction'
import { eventCorrectionError, eventCorrectionOutput, parseEventCorrectionWrite } from './roster-event-correction-http-model'
import { commitPostgresEventCorrections, preflightPostgresEventCorrections } from './roster-event-correction-postgres'
import { runPostgresSerializableTransaction } from './postgres-serializable-transaction'
import { usePostgresRosterDb } from './postgres-roster-db'

export async function handlePostgresEventCorrectionWrite(action: 'preflight' | 'commit', input: {
  method: string; body: unknown; headers?: Record<string, string | undefined>; apiToken?: string | null; authorized?: boolean
}) {
  const fail = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } })
  if (!input.authorized && !resolveApiAuth({ given: readApiToken(input.headers), configured: input.apiToken }).writeAuthorized) return fail(401, 'unauthorized', 'Configured API token required')
  if (input.method !== 'POST') return fail(405, 'method_not_allowed', 'Method not allowed')
  try {
    const command = parseEventCorrectionWrite(action, input.body)
    const db = usePostgresRosterDb(true)
    const { knownRedactors } = await importPostgresReceiptRedactor(db, { additionalSecrets: [input.apiToken] })
    const safety = (value: unknown) => isDeepStrictEqual(value, sanitizeEvidence(value, knownRedactors))
    const result = await runPostgresSerializableTransaction(db, tx => command.planHash === null
      ? preflightPostgresEventCorrections(tx, command.request, safety)
      : commitPostgresEventCorrections(tx, command.request, command.planHash, safety))
    return { status: 200, body: eventCorrectionOutput(result, safety, knownRedactors) }
  } catch (error) {
    const rejection = eventCorrectionError(error)
    return fail(rejection.status, rejection.code, rejection.message)
  }
}
