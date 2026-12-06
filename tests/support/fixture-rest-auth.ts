import { vi } from 'vitest'
import { usePostgresAuthDb } from '../../db/postgresql/auth-client'
import restAuth from '../../layers/core/server/middleware/00-rest-auth'
import { createStandaloneBetterAuth } from '../../layers/core/server/utils/auth-options'
import { registerFixtureAdmin, SYNTHETIC_ADMIN_EMAIL, SYNTHETIC_ADMIN_PASSWORD } from './admin-auth'

export async function fixtureRestAuth(token: string) {
  vi.stubEnv('NUXT_POSTGRES_AUTH_URL', process.env.NUXT_POSTGRES_DIRECTORY_URL)
  const db = usePostgresAuthDb()
  await registerFixtureAdmin(db.$client, token)
  const auth = createStandaloneBetterAuth({ db, secret: 'isolated-test-authentication-secret' })
  vi.stubGlobal('ensureServerAuth', () => auth)
  return restAuth
}

export async function fixtureRestSession(token = 'fixture-rest-session-token') {
  const middleware = await fixtureRestAuth(token)
  const auth = (globalThis as { ensureServerAuth?: () => ReturnType<typeof createStandaloneBetterAuth> }).ensureServerAuth?.()
  if (!auth) throw new Error('Standalone fixture auth not initialized')
  const { headers } = await auth.api.signInEmail({
    body: { email: SYNTHETIC_ADMIN_EMAIL, password: SYNTHETIC_ADMIN_PASSWORD },
    returnHeaders: true,
  })
  const cookie = headers.getSetCookie().map(value => value.split(';', 1)[0]).join('; ')
  if (!/(?:^|; )(?:__Secure-)?better-auth\.session_token=[^;]+/.test(cookie)) {
    throw new Error('Standalone fixture admin sign-in returned no session cookie')
  }
  return { middleware, cookie }
}
