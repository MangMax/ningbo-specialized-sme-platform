import { appLog, safeLogActor, type LogActor, type LogContext } from '../../lib/logging'
import { clientLogReport, clientReportKey, type ClientLogReport } from '../../lib/client-logging/report'
import { clientPageAttribution } from '../../lib/client-logging/contract'
import { CLIENT_LIBRARY_SIGNALS } from '../../lib/client-logging/library-contract'

export type ClientLogIntakeMode = 'admin' | 'anonymous_login'

const ANONYMOUS_LOGIN_DIAGNOSTIC_KINDS = new Set(['vue_error', 'interaction_failure', 'unhandled_rejection'])

export function isAnonymousLoginDiagnosticReport(report: ClientLogReport): boolean {
  return report.page === 'login'
    && report.kind !== 'library_signal'
    && ANONYMOUS_LOGIN_DIAGNOSTIC_KINDS.has(report.kind)
}

/** Process-local ceilings; not distributed quotas or authenticated client identities. */
export function createClientLogIntake(now = Date.now) {
  const peers = new Map<string, { start: number; requests: number; seen: Map<string, number> }>()
  let start = now(), requests = 0
  return {
    accept(
      body: unknown,
      peer: string,
      context: LogContext,
      options: { mode?: ClientLogIntakeMode; actor?: LogActor } = {},
    ) {
      const mode = options.mode ?? 'admin'
      const actor = safeLogActor(options.actor ?? context.actor)
      const time = now()
      if (time - start >= 60000) { start = time; requests = 0; peers.clear() }
      if (requests++ >= 120) return { status: 429, accepted: 0, duplicates: 0 }
      let state = peers.get(peer)
      if (!state) {
        // Global quota also bounds this map to 120 peers/window.
        state = { start: time, requests: 0, seen: new Map() }; peers.set(peer, state)
      }
      if (time - state.start >= 60000) { state.start = time; state.requests = 0; state.seen.clear() }
      if (state.requests++ >= 30) return { status: 429, accepted: 0, duplicates: 0 }
      if (!Array.isArray(body) || body.length < 1 || body.length > 8) return { status: 400, accepted: 0, duplicates: 0 }
      const reports = body.map(item => clientLogReport(item?.event))
      if (mode === 'anonymous_login' && reports.some(report => !report || !isAnonymousLoginDiagnosticReport(report))) {
        return { status: 401, accepted: 0, duplicates: 0 }
      }
      if (reports.some(report => !report)) return { status: 400, accepted: 0, duplicates: 0 }
      let accepted = 0, duplicates = 0
      for (const report of reports) {
        const key = clientReportKey(report!)
        const previous = state.seen.get(key)
        if (previous !== undefined && time - previous < 10000) { duplicates++; continue }
        // Keys are from a finite vocabulary, never raw error text or library arguments.
        state.seen.set(key, time)
        // Resolve the browser's bounded page self-report through the registered declarations.
        const { module, operationPage } = clientPageAttribution(report!.page)
        const logContext: LogContext = { requestId: context.requestId, traceId: context.traceId, module, ...(actor ? { actor } : {}) }
        if (report!.kind === 'library_signal') {
          const signal = CLIENT_LIBRARY_SIGNALS[report!.signal]
          appLog({ origin: { runtime: 'browser', integration: signal.integration, capture: 'hook', execution: 'page' },
            source: 'client', operation: signal.operation, outcome: signal.outcome, level: signal.level,
          }, logContext)
        } else appLog({ origin: { runtime: 'browser', integration: report!.kind === 'vue_error' ? 'vue' : report!.kind === 'interaction_failure' ? 'application' : 'browser', capture: report!.kind === 'interaction_failure' ? 'manual' : 'hook', execution: 'page' }, source: 'client', operation: `client.${operationPage}.${report!.kind}`,
          errorCode: report!.interaction, outcome: 'failure', level: report!.level, untrustedRelatedRequestId: report!.relatedRequestId,
        }, logContext)
        accepted++
      }
      return { status: 202, accepted, duplicates }
    },
  }
}
