import { expect, it } from 'vitest'
import { authorizeLogAction, type LogAction, type LogActionPrincipal } from '../../../layers/core/lib/logging/application'
import { logActorFromPrincipal, safeLogActor, safeLogEvent } from '../../../layers/core/lib/logging/privacy'
import { AUTH_API_KEY_PRESETS } from '../../../layers/core/server/utils/auth-contract'

const ALL_ACTIONS: readonly LogAction[] = ['list', 'detail', 'policy', 'setPolicy', 'clear']
const READ_ACTIONS: readonly LogAction[] = ['list', 'detail', 'policy']
const WRITE_ACTIONS: readonly LogAction[] = ['setPolicy', 'clear']

const adminSession: LogActionPrincipal = {
  type: 'admin',
  id: 'admin-u1',
  via: 'session',
}

const apiKey = (preset: keyof typeof AUTH_API_KEY_PRESETS): LogActionPrincipal => ({
  type: 'admin',
  id: 'admin-u1',
  via: 'api_key',
  permissions: AUTH_API_KEY_PRESETS[preset].permissions,
})

it('enforces trusted principal and action-level log permissions identically across REST and MCP', () => {
  for (const surface of ['rest', 'mcp'] as const) {
    for (const action of ALL_ACTIONS) {
      expect(authorizeLogAction(action, undefined, surface)).toEqual({ ok: false, status: 401, code: 'log_access_denied' })
      expect(authorizeLogAction(action, { type: 'anonymous' }, surface)).toEqual({ ok: false, status: 401, code: 'log_access_denied' })
      expect(authorizeLogAction(action, { type: 'service', id: 'scheduler:roster_export_cleanup', via: 'nitro_schedule' }, surface)).toEqual({ ok: false, status: 401, code: 'log_access_denied' })
      expect(authorizeLogAction(action, adminSession, surface)).toEqual({ ok: true, principal: adminSession })
    }

    const logsReadKey = apiKey('ops_logs_read')
    for (const action of READ_ACTIONS) {
      expect(authorizeLogAction(action, logsReadKey, surface)).toEqual({ ok: true, principal: logsReadKey })
      expect(authorizeLogAction(action, apiKey('rest_readonly'), surface)).toEqual({ ok: false, status: 403, code: 'forbidden' })
      expect(authorizeLogAction(action, apiKey('rest_automation'), surface)).toEqual({ ok: false, status: 403, code: 'forbidden' })
      expect(authorizeLogAction(action, apiKey('mcp_readonly'), surface)).toEqual({ ok: false, status: 403, code: 'forbidden' })
      expect(authorizeLogAction(action, apiKey('mcp_ingestion'), surface)).toEqual({ ok: false, status: 403, code: 'forbidden' })
    }
    for (const action of WRITE_ACTIONS) {
      expect(authorizeLogAction(action, logsReadKey, surface)).toEqual({ ok: false, status: 403, code: 'forbidden' })
      expect(authorizeLogAction(action, apiKey('rest_automation'), surface)).toEqual({ ok: false, status: 403, code: 'forbidden' })
      expect(authorizeLogAction(action, apiKey('mcp_ingestion'), surface)).toEqual({ ok: false, status: 403, code: 'forbidden' })
    }
  }

  const restOnlyLogsKey: LogActionPrincipal = {
    type: 'admin',
    id: 'admin-u1',
    via: 'api_key',
    permissions: { surface: ['rest'], logs: ['read'] },
  }
  expect(authorizeLogAction('list', restOnlyLogsKey, 'rest').ok).toBe(true)
  expect(authorizeLogAction('list', restOnlyLogsKey, 'mcp')).toEqual({ ok: false, status: 403, code: 'forbidden' })
})

it('projects controlled actor fields and strips free text, emails, cookies, and tokens', () => {
  expect(safeLogActor({
    type: 'admin',
    id: 'admin-u1',
    via: 'session',
    email: 'admin@example.com',
    name: 'Alice',
    token: 'secret-token',
    initiatedByType: 'admin',
    initiatedById: 'ignored',
  })).toEqual({ type: 'admin', id: 'admin-u1', via: 'session' })

  expect(safeLogActor({ type: 'admin', id: 'admin@example.com', via: 'session' })).toEqual({ type: 'admin', via: 'session' })
  expect(safeLogActor({ type: 'anonymous', id: 'spoofed', via: 'session' })).toEqual({ type: 'anonymous' })
  expect(safeLogActor({ type: 'forged' })).toBeUndefined()

  expect(logActorFromPrincipal({
    type: 'job_worker',
    id: 'worker:platform-query-batch',
    via: 'job_runner',
    initiatedBy: { type: 'admin', id: 'admin-u1', via: 'api_key' },
    reopenedBy: { type: 'admin', id: 'admin-u2', via: 'session' },
  })).toEqual({
    type: 'job_worker',
    id: 'worker:platform-query-batch',
    via: 'job_runner',
    initiatedByType: 'admin',
    initiatedById: 'admin-u1',
    reopenedById: 'admin-u2',
  })

  expect(logActorFromPrincipal({
    type: 'job_worker',
    id: 'worker:platform-query-batch',
    via: 'job_runner',
    initiatedBy: { type: 'unknown' },
    reopenedBy: { type: 'admin', id: 'admin-u2', via: 'session' },
  })).toEqual({
    type: 'job_worker',
    id: 'worker:platform-query-batch',
    via: 'job_runner',
    reopenedById: 'admin-u2',
  })

  expect(logActorFromPrincipal({
    type: 'service',
    id: 'scheduler:roster_export_cleanup',
    via: 'nitro_schedule',
  })).toEqual({
    type: 'service',
    id: 'scheduler:roster_export_cleanup',
    via: 'nitro_schedule',
  })

  const authEvent = safeLogEvent({ source: 'auth', operation: 'auth.sign_in', outcome: 'success', actor: { type: 'admin', id: 'admin-u1', via: 'session' } })
  expect(authEvent.source).toBe('auth')
  expect(authEvent.actor).toEqual({ type: 'admin', id: 'admin-u1', via: 'session' })

  const logEvent = safeLogEvent({ source: 'log', operation: 'logging.clear', outcome: 'success' })
  expect(logEvent.source).toBe('log')
  expect(logEvent.actor).toBeUndefined()
})
