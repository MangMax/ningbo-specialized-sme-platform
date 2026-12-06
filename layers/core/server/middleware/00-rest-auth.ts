import { defineMiddleware } from 'nitro/h3'
import { requireRestAdminPrincipal } from '../utils/auth-principal'
import { matchRestRouteAuthPolicy } from '../utils/rest-auth-policy'

/**
 * Unified REST authorization middleware for `#950`.
 *
 * - Evaluates the explicit REST route policy table before any route handler runs.
 * - Preserves sliding session cookie renewal (`Set-Cookie`) on protected requests.
 * - Stores the resolved `AdminPrincipal` on `event.context.authPrincipal` for
 *   downstream handlers (actor injection, session-only checks, and shared #952/#953 handoff).
 * - Leaves public `/api/health`, `/api/auth/**`, `/api/settings/api-keys/**`,
 *   `/api/uploads/**` (tus), `/mcp` (#951), `#952` job/task-center routes, `#953` log routes,
 *   and unmatched `/api/*` (404) untouched.
 */
export default defineMiddleware(async (event) => {
  const url = new URL(event.req.url)
  const policy = matchRestRouteAuthPolicy(event.req.method, url.pathname)
  if (policy.kind !== 'protected') return

  const result = await requireRestAdminPrincipal(event, {
    ...policy.requirement,
    csrf: policy.csrf,
  })
  if (!result.ok) {
    return result.response
  }
})
