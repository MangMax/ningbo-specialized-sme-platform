import type { AuthorizationRequirement, PermissionToken } from './auth-principal'

export type RestRouteAuthPolicy =
  | { kind: 'public' }
  | { kind: 'passthrough'; owner: '#948' | '#951' | '#952' | '#953' | '#959' | 'tus-middleware' | 'non-rest' }
  | { kind: 'deferred_to_route'; owner: '#950' }
  | { kind: 'unmatched' }
  | { kind: 'protected'; requirement: AuthorizationRequirement; csrf: boolean }

interface RestRouteRule {
  methods: readonly string[]
  pattern: string
  permission?: PermissionToken
  requireSession?: boolean
  csrf?: boolean
  deferred?: boolean
  passthroughOwner?: '#948' | '#951' | '#952' | '#953' | '#959' | 'tus-middleware'
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Explicit REST authorization table aligned with
 * `docs/adr/2026-12-06-admin-auth-operation-matrix.md` §4.
 *
 * - `#950` enforces all general REST routes, credentials (session-only), files,
 *   PDF pages, synchronous exports, and body-branching difference-snapshots.
 * - `tus` (`/api/uploads/**`) enforces its own auth + OPTIONS origin check in `tus.ts`.
 * - The auth and settings account routes enforce their own session rules.
 * - `#951` owns `/mcp`.
 * - `#952` owns `/api/jobs/**`, `/api/task-center/**`, `/api/scheduled-tasks`,
 *   `/api/job-artifacts/:id`, `/api/lead-lists/exports/**`, and `/api/roster/exports/current/**`.
 * - `#953` owns `/api/logs/**`.
 */
const REST_AUTH_RULES: readonly RestRouteRule[] = [
  // #948 auth & API key management (self-guarded)
  { methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'], pattern: '/api/auth', passthroughOwner: '#948' },
  { methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'], pattern: '/api/auth/**', passthroughOwner: '#948' },
  { methods: ['GET', 'POST'], pattern: '/api/settings/admin-accounts', passthroughOwner: '#959' },
  { methods: ['GET', 'POST'], pattern: '/api/settings/api-keys', passthroughOwner: '#948' },
  { methods: ['DELETE'], pattern: '/api/settings/api-keys/:id', passthroughOwner: '#948' },

  // tus upload middleware (self-guarded in middleware/tus.ts)
  { methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'], pattern: '/api/uploads', passthroughOwner: 'tus-middleware' },
  { methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'], pattern: '/api/uploads/**', passthroughOwner: 'tus-middleware' },

  // #952 task-center / jobs / scheduled-tasks / async exports
  { methods: ['GET'], pattern: '/api/jobs', permission: 'jobs:read' },
  { methods: ['POST'], pattern: '/api/jobs', permission: 'jobs:write' },
  { methods: ['GET'], pattern: '/api/jobs/kinds', permission: 'jobs:read' },
  { methods: ['GET'], pattern: '/api/jobs/:id', permission: 'jobs:read' },
  { methods: ['DELETE'], pattern: '/api/jobs/:id', permission: 'jobs:write' },
  { methods: ['GET'], pattern: '/api/scheduled-tasks', permission: 'jobs:read' },
  { methods: ['GET'], pattern: '/api/task-center', permission: 'jobs:read' },
  { methods: ['GET'], pattern: '/api/task-center/events', permission: 'jobs:read' },
  { methods: ['GET'], pattern: '/api/task-center/:id', permission: 'jobs:read' },
  { methods: ['POST'], pattern: '/api/task-center/:id/cancel', permission: 'jobs:write' },
  { methods: ['POST'], pattern: '/api/task-center/:id/retry', permission: 'jobs:write' },
  { methods: ['GET'], pattern: '/api/job-artifacts/:id', permission: 'jobs:read' },
  { methods: ['POST'], pattern: '/api/lead-lists/exports', permission: 'jobs:write' },
  { methods: ['GET'], pattern: '/api/lead-lists/exports/:jobId/download', permission: 'jobs:read' },
  { methods: ['GET'], pattern: '/api/roster/exports/current/capabilities', permission: 'jobs:read' },
  { methods: ['POST'], pattern: '/api/roster/exports/current/innovative-sme', permission: 'jobs:write' },
  { methods: ['POST'], pattern: '/api/roster/exports/current/little-giant', permission: 'jobs:write' },
  { methods: ['POST'], pattern: '/api/roster/exports/current/specialized-sme', permission: 'jobs:write' },

  // #953 logging routes (shared principal interface ready; client diagnostics preserved)
  { methods: ['GET'], pattern: '/api/logs', passthroughOwner: '#953' },
  { methods: ['GET', 'PATCH'], pattern: '/api/logs/policy', passthroughOwner: '#953' },
  { methods: ['POST'], pattern: '/api/logs/clear', passthroughOwner: '#953' },
  { methods: ['POST'], pattern: '/api/logs/client', passthroughOwner: '#953' },
  { methods: ['GET'], pattern: '/api/logs/:id', passthroughOwner: '#953' },

  // core — dictionaries & enterprise shared kernel
  { methods: ['GET'], pattern: '/api/core/dictionaries/:kind', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/core/dictionaries/:kind', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/core/enterprises', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/core/enterprises', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/core/enterprises/match-candidates', permission: 'business:read', csrf: true },
  { methods: ['GET'], pattern: '/api/core/enterprises/:id/details', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/core/enterprises/:id/details', permission: 'business:write' },
  { methods: ['PATCH'], pattern: '/api/core/enterprises/:id/membership', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/core/enterprises/:id/sources', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/cultivation/enterprises/:id', permission: 'business:read' },

  // core — credentials (browser admin session only; API keys always 403)
  { methods: ['GET'], pattern: '/api/settings/credentials', requireSession: true, csrf: false },
  { methods: ['PATCH', 'DELETE'], pattern: '/api/settings/credentials', requireSession: true, csrf: true },
  { methods: ['POST'], pattern: '/api/settings/credentials/:key/reveal', requireSession: true, csrf: true },

  // core — file library, OCR, PDF pages
  { methods: ['GET'], pattern: '/api/file-library', permission: 'files:read' },
  { methods: ['GET'], pattern: '/api/files', permission: 'files:read' },
  { methods: ['POST'], pattern: '/api/files/register', permission: 'files:write' },
  { methods: ['GET'], pattern: '/api/files/:id/maintenance', permission: 'files:read' },
  { methods: ['POST'], pattern: '/api/files/:id/restore', permission: 'files:write' },
  { methods: ['GET'], pattern: '/api/files/:id/physical-recovery', permission: 'files:read' },
  { methods: ['POST'], pattern: '/api/files/:id/physical-recovery', permission: 'files:write' },
  { methods: ['GET'], pattern: '/api/files/:id/ocr-pages/:page', permission: 'files:read' },
  { methods: ['PUT', 'DELETE'], pattern: '/api/files/:id/ocr-pages/:page', permission: 'files:write' },
  { methods: ['GET'], pattern: '/api/ocr-results', permission: 'files:read' },
  { methods: ['POST', 'DELETE'], pattern: '/api/ocr-results', permission: 'files:write' },
  { methods: ['GET'], pattern: '/api/ocr-results/markdown', permission: 'files:read' },
  { methods: ['GET'], pattern: '/api/pdf-pages', permission: 'files:read' },
  { methods: ['POST'], pattern: '/api/pdf-pages', permission: 'files:write' },

  // sme-roster — file parse / segments / event-sync (must precede /api/files/** catch-all)
  { methods: ['GET'], pattern: '/api/files/:id/parse-result', permission: 'business:read' },
  { methods: ['PATCH', 'PUT'], pattern: '/api/files/:id/parse-result', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/files/:id/parse-result/history', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/files/:id/parse-result/preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/files/:id/parse-result/commit', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/files/:id/segments', permission: 'files:read' },
  { methods: ['POST'], pattern: '/api/files/:id/segments/preflight', permission: 'files:write' },
  { methods: ['POST'], pattern: '/api/files/:id/segments/commit', permission: 'files:write' },
  { methods: ['POST'], pattern: '/api/files/:id/event-sync/preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/files/:id/event-sync/commit', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/files/:id/event-sync/browser-preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/files/:id/event-sync/browser-commit', permission: 'business:write' },

  // core — file content & metadata routes (catch-all after specific /api/files/:id/* routes)
  { methods: ['PATCH', 'DELETE'], pattern: '/api/files/:id', permission: 'files:write' },
  { methods: ['GET', 'HEAD'], pattern: '/api/files/:id', permission: 'files:read' },
  { methods: ['GET', 'HEAD'], pattern: '/api/files/**', permission: 'files:read' },

  { methods: ['GET'], pattern: '/api/enterprise-history', requireSession: true, csrf: false },

  { methods: ['GET'], pattern: '/api/visit-transfers', requireSession: true, csrf: false },
  { methods: ['POST'], pattern: '/api/visit-transfers', requireSession: true, csrf: true },

  // economic-indicators
  { methods: ['GET'], pattern: '/api/economic-indicators/panorama', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/economic-indicators/panorama-export', permission: 'files:read' },
  { methods: ['GET'], pattern: '/api/economic-indicators/provenance', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/economic-indicators/values', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/economic-indicators/adoptions', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/economic-indicators/materials', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/economic-indicators/values', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/economic-indicators/workbook', permission: 'business:write' },

  // lead-lists
  { methods: ['GET'], pattern: '/api/lead-lists/versions', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/lead-lists/versions', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/lead-lists/versions/browser-create', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/lead-lists/versions/:id', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/lead-lists/versions/:id/identities', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/lead-lists/versions/:id/sources', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/lead-lists/versions/:id/sources/:sourceId/download', permission: 'files:read' },
  { methods: ['POST'], pattern: '/api/lead-lists/versions/:id/supplement', permission: 'business:write' },

  // sme-roster — enterprises, records, exports, files
  { methods: ['GET'], pattern: '/api/enterprises/:id', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/export', permission: 'files:read' },
  { methods: ['GET'], pattern: '/api/records', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/sme-roster/files', permission: 'files:read' },

  // sme-roster — platform queries, batches, archives, snapshots
  { methods: ['POST'], pattern: '/api/platform/batches', permission: 'jobs:write' },
  { methods: ['GET'], pattern: '/api/platform/batches/:batchId', permission: 'jobs:read' },
  { methods: ['POST'], pattern: '/api/platform/batches/:batchId/retry', permission: 'jobs:write' },
  { methods: ['GET'], pattern: '/api/platform/batches/:batchId/items/:itemId', permission: 'jobs:read' },
  { methods: ['GET'], pattern: '/api/platform/business-processes', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/platform/business-processes/:recordId', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/platform/capabilities', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/platform/declarations', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/platform/declarations/:recordId', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/platform/filter-options', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/platform/queries', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/platform/query', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/platform/recognized-directory', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/platform/recognized-directory/:recordId', permission: 'business:read' },
  { methods: ['DELETE'], pattern: '/api/platform/records/:id/previous', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/platform/snapshots', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/platform/snapshots/diff', permission: 'business:read' },

  // sme-roster — roster queries, decisions, difference-snapshots, aliases, facts, profile, events, evidence, imports, dispositions
  { methods: ['GET'], pattern: '/api/roster/browser-context', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/current-enterprises', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/decision-lifecycle/current', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/decision-lifecycle/history', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/roster/decision-lifecycle/commands', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/decision-lifecycle/qualification-preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/decision-lifecycle/qualification-commit', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/decision-lifecycle/:id', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/dictionaries/titles', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/roster/difference-snapshots', deferred: true },
  { methods: ['GET'], pattern: '/api/roster/difference-snapshots/:id', permission: 'jobs:read' },
  { methods: ['GET'], pattern: '/api/roster/differences', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/enterprises', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/enterprises/:id', permission: 'business:read' },
  { methods: ['PATCH'], pattern: '/api/roster/enterprises/:id', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/enterprises/:id/aliases', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/enterprises/:id/aliases/:aliasId', permission: 'business:read' },
  { methods: ['PATCH'], pattern: '/api/roster/enterprises/:id/aliases/:aliasId', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/enterprises/:id/aliases/:aliasId/history', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/enterprises/:id/facts', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/roster/enterprises/:id/facts/preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/enterprises/:id/facts/commit', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/enterprises/:id/facts/browser-preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/enterprises/:id/facts/browser-commit', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/enterprises/:id/profile', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/enterprises/:id/profile-history', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/roster/events/corrections/preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/events/corrections/commit', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/events/:id', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/events/:id/audit', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/roster/evidence/corrections/preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/evidence/corrections/commit', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/evidence/corrections/batches/:key', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/roster/evidence/pages', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/evidence/:id', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/evidence/:id/audit', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/export', permission: 'files:read' },
  { methods: ['POST'], pattern: '/api/roster/import/preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/import/commit', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/import/replay', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/import/duplicate-candidates', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/import/intake/browser', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/import/intake/:id', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/import/intake/:id/browser', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/roster/import/intake/:id/supplement', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/import/intake/:id/browser-supplement', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/import/intake/:id/remove', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/import/receipts', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/import/receipts/history', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/import/receipts/items', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/ledger-years', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/recognitions', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/title-cycle-dispositions/current', permission: 'business:read' },
  { methods: ['GET'], pattern: '/api/roster/title-cycle-dispositions/history', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/roster/title-cycle-dispositions/preflight', permission: 'business:write' },
  { methods: ['POST'], pattern: '/api/roster/title-cycle-dispositions/commit', permission: 'business:write' },
  { methods: ['GET'], pattern: '/api/roster/uscc-research', permission: 'business:read' },
  { methods: ['POST'], pattern: '/api/roster/uscc-research', permission: 'business:write' },
]

function normalizePath(pathname: string): string {
  if (!pathname || pathname === '/') return '/'
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
}

function matchPathPattern(pattern: string, pathname: string): boolean {
  if (pattern === pathname) return true
  const patternParts = pattern.split('/').filter(Boolean)
  const pathParts = pathname.split('/').filter(Boolean)
  for (let i = 0; i < patternParts.length; i++) {
    const part = patternParts[i]!
    if (part === '**') {
      return i < pathParts.length
    }
    if (i >= pathParts.length) return false
    if (part.startsWith(':')) continue
    if (part !== pathParts[i]) return false
  }
  return pathParts.length === patternParts.length
}

export function matchRestRouteAuthPolicy(rawMethod: string, rawPathname: string): RestRouteAuthPolicy {
  const method = rawMethod.toUpperCase()
  const pathname = normalizePath(rawPathname)

  if (pathname === '/mcp') {
    return { kind: 'passthrough', owner: '#951' }
  }
  if (pathname !== '/api' && !pathname.startsWith('/api/')) {
    return { kind: 'passthrough', owner: 'non-rest' }
  }
  if (pathname === '/api/health' && method === 'GET') {
    return { kind: 'public' }
  }

  for (const rule of REST_AUTH_RULES) {
    if (!rule.methods.includes(method) && !(method === 'HEAD' && rule.methods.includes('GET'))) continue
    if (!matchPathPattern(rule.pattern, pathname)) continue
    if (rule.passthroughOwner) {
      return { kind: 'passthrough', owner: rule.passthroughOwner }
    }
    if (rule.deferred) {
      return { kind: 'deferred_to_route', owner: '#950' }
    }
    return {
      kind: 'protected',
      requirement: {
        surface: 'rest',
        ...(rule.permission ? { permission: rule.permission } : {}),
        ...(rule.requireSession ? { requireSession: true } : {}),
      },
      csrf: rule.csrf ?? MUTATING_METHODS.has(method),
    }
  }

  return { kind: 'unmatched' }
}

export const REST_SESSION_SECURITY: readonly Readonly<Record<string, readonly string[]>>[] = [
  { adminSession: [] },
  { localAdminSession: [] },
]

export const REST_ADMIN_SECURITY: readonly Readonly<Record<string, readonly string[]>>[] = [
  { adminSession: [] },
  { localAdminSession: [] },
  { bearerAuth: [] },
  { apiKeyHeader: [] },
]

export interface RestAuthOpenApiDocument {
  paths?: Record<string, Record<string, { security?: Array<Record<string, string[]>> } | undefined> | undefined>
}

const OPENAPI_HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options'])

function cloneSecurity(entries: readonly Readonly<Record<string, readonly string[]>>[]): Array<Record<string, string[]>> {
  return entries.map(entry => Object.fromEntries(Object.entries(entry).map(([key, scopes]) => [key, [...scopes]])))
}

/**
 * Aligns OpenAPI `security` declarations for protected `#950`/`#952` REST
 * operations with `matchRestRouteAuthPolicy`, reusing the global security
 * schemes without modifying `#948`/`#951`/`#953` or public routes.
 */
export function extendRestAuthOpenApi(document: RestAuthOpenApiDocument): void {
  const paths = document.paths
  if (!paths) return
  for (const [openApiPath, pathItem] of Object.entries(paths)) {
    if (!pathItem) continue
    const samplePath = openApiPath
      .replace(/\{\*[^}]+\}/g, 'a/b')
      .replace(/\{[^}]+\}/g, '1')
    for (const [rawMethod, operation] of Object.entries(pathItem)) {
      if (!operation || typeof operation !== 'object') continue
      if (!OPENAPI_HTTP_METHODS.has(rawMethod.toLowerCase())) continue
      const policy = matchRestRouteAuthPolicy(rawMethod, samplePath)
      if (policy.kind === 'protected') {
        operation.security = cloneSecurity(policy.requirement.requireSession ? REST_SESSION_SECURITY : REST_ADMIN_SECURITY)
      } else if (policy.kind === 'deferred_to_route') {
        operation.security = cloneSecurity(REST_ADMIN_SECURITY)
      }
    }
  }
}
