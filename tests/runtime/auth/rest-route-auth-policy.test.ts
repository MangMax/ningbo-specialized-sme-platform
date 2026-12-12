import { expect, it } from 'vitest'
import {
  extendRestAuthOpenApi,
  matchRestRouteAuthPolicy,
  REST_ADMIN_SECURITY,
  REST_SESSION_SECURITY,
} from '../../../layers/core/server/utils/rest-auth-policy'
import {
  injectNestedStructuredActor,
  injectStructuredActor,
  injectTextActor,
} from '../../../layers/core/server/utils/auth-principal'
import type { AdminPrincipal } from '../../../layers/core/server/utils/auth-contract'

it('classifies public health, unmatched API paths, and #948/#951/#952/#953 passthrough boundaries', () => {
  expect(matchRestRouteAuthPolicy('GET', '/api/health')).toEqual({ kind: 'public' })
  expect(matchRestRouteAuthPolicy('HEAD', '/api/health')).toEqual({ kind: 'unmatched' })
  expect(matchRestRouteAuthPolicy('POST', '/api/health')).toEqual({ kind: 'unmatched' })

  expect(matchRestRouteAuthPolicy('GET', '/api/does-not-exist')).toEqual({ kind: 'unmatched' })
  expect(matchRestRouteAuthPolicy('POST', '/api/files/1/nonexistent-subpath')).toEqual({ kind: 'unmatched' })

  expect(matchRestRouteAuthPolicy('POST', '/api/auth/sign-in/email')).toEqual({ kind: 'passthrough', owner: '#948' })
  expect(matchRestRouteAuthPolicy('GET', '/api/settings/api-keys')).toEqual({ kind: 'passthrough', owner: '#948' })
  expect(matchRestRouteAuthPolicy('DELETE', '/api/settings/api-keys/k1')).toEqual({ kind: 'passthrough', owner: '#948' })
  expect(matchRestRouteAuthPolicy('POST', '/mcp')).toEqual({ kind: 'passthrough', owner: '#951' })
  expect(matchRestRouteAuthPolicy('POST', '/api/uploads')).toEqual({ kind: 'passthrough', owner: 'tus-middleware' })
  expect(matchRestRouteAuthPolicy('PATCH', '/api/uploads/abc123')).toEqual({ kind: 'passthrough', owner: 'tus-middleware' })
  expect(matchRestRouteAuthPolicy('GET', '/api/jobs')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'jobs:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('POST', '/api/jobs')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'jobs:write' },
    csrf: true,
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/task-center/events')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'jobs:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/job-artifacts/job1')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'jobs:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('POST', '/api/task-center/job1/retry')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'jobs:write' },
    csrf: true,
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/scheduled-tasks')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'jobs:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('POST', '/api/logs/client')).toEqual({ kind: 'passthrough', owner: '#953' })
  expect(matchRestRouteAuthPolicy('GET', '/api/logs')).toEqual({ kind: 'passthrough', owner: '#953' })
  expect(matchRestRouteAuthPolicy('GET', '/login')).toEqual({ kind: 'passthrough', owner: 'non-rest' })
})

it('maps #950 REST routes to exact surface, action permissions, session-only, CSRF, and deferred branches', () => {
  expect(matchRestRouteAuthPolicy('HEAD', '/api/file-library')).toEqual(matchRestRouteAuthPolicy('GET', '/api/file-library'))
  expect(matchRestRouteAuthPolicy('GET', '/api/cultivation/enterprises/1')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'business:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/core/enterprises')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'business:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('POST', '/api/core/enterprises')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'business:write' },
    csrf: true,
  })
  expect(matchRestRouteAuthPolicy('POST', '/api/core/enterprises/match-candidates')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'business:read' },
    csrf: true,
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/settings/credentials')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', requireSession: true },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('PATCH', '/api/settings/credentials')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', requireSession: true },
    csrf: true,
  })
  expect(matchRestRouteAuthPolicy('POST', '/api/settings/credentials/core.ocrToken/reveal')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', requireSession: true },
    csrf: true,
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/pdf-pages')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'files:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/files/jxj/announcement/2024/test.pdf')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'files:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('HEAD', '/api/files/12')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'files:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('PATCH', '/api/files/12/parse-result')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'business:write' },
    csrf: true,
  })
  expect(matchRestRouteAuthPolicy('POST', '/api/files/12/segments/commit')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'files:write' },
    csrf: true,
  })
  expect(matchRestRouteAuthPolicy('POST', '/api/roster/difference-snapshots')).toEqual({
    kind: 'deferred_to_route',
    owner: '#950',
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/roster/difference-snapshots/job-1')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'jobs:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/export')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'files:read' },
    csrf: false,
  })
  expect(matchRestRouteAuthPolicy('GET', '/api/roster/export')).toEqual({
    kind: 'protected',
    requirement: { surface: 'rest', permission: 'files:read' },
    csrf: false,
  })
})

it('overrides spoofed client actor with trusted session or API key actor before preflight and commit', () => {
  const sessionPrincipal: AdminPrincipal = {
    type: 'admin',
    id: 'u-alice',
    name: 'Alice',
    email: 'alice@example.com',
    via: 'session',
    permissions: { surface: ['rest', 'mcp'] },
  }
  const keyPrincipal: AdminPrincipal = {
    type: 'admin',
    id: 'u-alice',
    name: 'Alice',
    email: 'alice@example.com',
    via: 'api_key',
    keyId: 'k-123',
    permissions: { surface: ['rest'], business: ['read', 'write'] },
  }

  expect(injectStructuredActor({ actor: { type: 'user', id: 'spoofed' }, basis: 'b' }, sessionPrincipal)).toEqual({
    actor: { type: 'user', id: 'admin:u-alice' },
    basis: 'b',
  })
  expect(injectNestedStructuredActor(
    { request: { actor: { type: 'agent', id: 'spoofed' }, basis: 'b' }, planHash: 'abc' },
    'request', keyPrincipal,
  )).toEqual({
    request: { actor: { type: 'agent', id: 'admin:u-alice:key:k-123' }, basis: 'b' },
    planHash: 'abc',
  })
  expect(injectTextActor({ actor: 'spoofed-text', basis: 'b' }, sessionPrincipal)).toEqual({
    actor: 'admin:u-alice',
    basis: 'b',
  })
  expect(injectTextActor({ actor: 'spoofed-text', basis: 'b' }, keyPrincipal)).toEqual({
    actor: 'admin:u-alice:key:k-123',
    basis: 'b',
  })
})

it('aligns #950 and #952 OpenAPI security declarations from the REST auth policy without touching other owners', () => {
  type Op = { security?: Array<Record<string, string[]>> }
  const document: { paths: Record<string, Record<string, Op>> } = {
    paths: {
      '/api/health': { get: { security: [] } },
      '/api/core/enterprises/{id}/details': { post: { security: [{ bearerAuth: [] }, {}] } },
      '/api/lead-lists/versions/{id}/sources': { post: { security: [{ bearerAuth: [] }, {}] } },
      '/api/lead-lists/versions/{id}/supplement': { post: { security: [{ bearerAuth: [] }, {}] } },
      '/api/core/enterprises': { get: {} },
      '/api/settings/credentials': { get: { security: [] }, patch: { security: [] } },
      '/api/settings/credentials/{key}/reveal': { post: { security: [] } },
      '/api/roster/difference-snapshots': { post: { security: [{ bearerAuth: [] }] } },
      '/api/jobs': { get: {}, post: { security: [{ bearerAuth: [] }] } },
      '/api/jobs/kinds': { get: {} },
      '/api/roster/exports/current/capabilities': { get: {} },
      '/api/logs': { get: { security: [{ bearerAuth: [] }] } },
      '/mcp': { post: {} },
    },
  }

  extendRestAuthOpenApi(document)

  expect(document.paths['/api/health']!.get!.security).toEqual([])
  expect(document.paths['/api/core/enterprises/{id}/details']!.post!.security).toEqual(REST_ADMIN_SECURITY)
  expect(document.paths['/api/lead-lists/versions/{id}/sources']!.post!.security).toEqual(REST_ADMIN_SECURITY)
  expect(document.paths['/api/lead-lists/versions/{id}/supplement']!.post!.security).toEqual(REST_ADMIN_SECURITY)
  expect(document.paths['/api/core/enterprises']!.get!.security).toEqual(REST_ADMIN_SECURITY)
  expect(document.paths['/api/settings/credentials']!.get!.security).toEqual(REST_SESSION_SECURITY)
  expect(document.paths['/api/settings/credentials']!.patch!.security).toEqual(REST_SESSION_SECURITY)
  expect(document.paths['/api/settings/credentials/{key}/reveal']!.post!.security).toEqual(REST_SESSION_SECURITY)
  expect(document.paths['/api/roster/difference-snapshots']!.post!.security).toEqual(REST_ADMIN_SECURITY)
  expect(document.paths['/api/jobs']!.get!.security).toEqual(REST_ADMIN_SECURITY)
  expect(document.paths['/api/jobs']!.post!.security).toEqual(REST_ADMIN_SECURITY)
  expect(document.paths['/api/jobs/kinds']!.get!.security).toEqual(REST_ADMIN_SECURITY)
  expect(document.paths['/api/roster/exports/current/capabilities']!.get!.security).toEqual(REST_ADMIN_SECURITY)
  expect(document.paths['/api/logs']!.get!.security).toEqual([{ bearerAuth: [] }])
  expect(document.paths['/mcp']!.post).toEqual({})
})
