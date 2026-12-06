import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { postgresRuntimeFixture } from '../../support/postgres-fixture.mjs'
import { startAuthServer } from './fixtures'

it('keeps /api/health and /mcp outside page auth redirects, serves anonymous SPA shell without business data, and omits dev-only better-auth endpoints in production build', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'admin-page-route-rules-'))
  const fixture = await postgresRuntimeFixture({ dir })
  let server: Awaited<ReturnType<typeof startAuthServer>> | undefined
  try {
    server = await startAuthServer({ dir, directoryUrl: fixture.url, authUrl: fixture.url })
    const { baseUrl } = server

    // 1. Anonymous initial HTML response for protected deep link is SPA shell (ssr: false),
    //    never redirects to external origin and contains no business data or SSR payload.
    const deepLinkRes = await fetch(`${baseUrl}/current-enterprises?q=test#section`, { redirect: 'manual' })
    expect(deepLinkRes.status).toBe(200)
    expect(deepLinkRes.headers.get('content-type')).toContain('text/html')
    const deepLinkHtml = await deepLinkRes.text()
    expect(deepLinkHtml).toContain('<div id="__nuxt"></div>')
    expect(deepLinkHtml).toContain('data-ssr="false"')
    expect(deepLinkHtml).toContain('[{"serverRendered":1},false]')
    expect(deepLinkHtml).not.toContain('913302')

    // 2. /login serves SPA shell cleanly.
    const loginRes = await fetch(`${baseUrl}/login`, { redirect: 'manual' })
    expect(loginRes.status).toBe(200)
    expect(loginRes.headers.get('content-type')).toContain('text/html')

    // 3. Public health probe and Better Auth health stay accessible (not intercepted by routeRules).
    const healthRes = await fetch(`${baseUrl}/api/health`, { redirect: 'manual' })
    expect(healthRes.status).toBe(200)
    const authOkRes = await fetch(`${baseUrl}/api/auth/ok`, { redirect: 'manual' })
    expect(authOkRes.status).toBe(200)
    const sessionRes = await fetch(`${baseUrl}/api/auth/get-session`, { redirect: 'manual' })
    expect(sessionRes.status).toBe(200)
    expect(await sessionRes.json()).toBeNull()

    // 4. /mcp is NOT intercepted by @nuxtjs/better-auth route-access.js (stays handled by MCP dispatcher).
    const mcpRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'probe', version: '1.0' } } }),
    })
    expect(mcpRes.status).not.toBe(302)
    expect(mcpRes.headers.get('location')).toBeNull()

    // 5. Dev-only better-auth and OpenAPI endpoints are absent in production build.
    for (const devPath of [
      '/api/_better-auth/config',
      '/api/_better-auth/sessions',
      '/api/_better-auth/users',
      '/api/_better-auth/accounts',
      '/_openapi.json',
      '/_scalar',
    ]) {
      const res = await fetch(`${baseUrl}${devPath}`, { redirect: 'manual' })
      expect(res.status, `expected 404 for ${devPath}`).toBe(404)
    }
  } finally {
    await server?.stop()
    await fixture.close()
    await rm(dir, { recursive: true, force: true })
  }
}, 60_000)
