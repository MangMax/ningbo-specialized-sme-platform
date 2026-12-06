import { vi } from 'vitest'
import { usePostgresAuthDb } from '../../db/postgresql/auth-client'
import restAuth from '../../layers/core/server/middleware/00-rest-auth'
import { createStandaloneBetterAuth } from '../../layers/core/server/utils/auth-options'
import { registerFixtureAdmin } from './admin-auth'

export async function fixtureRestAuth(token: string) {
  vi.stubEnv('NUXT_POSTGRES_AUTH_URL', process.env.NUXT_POSTGRES_DIRECTORY_URL)
  const db = usePostgresAuthDb()
  await registerFixtureAdmin(db.$client, token)
  const auth = createStandaloneBetterAuth({ db, secret: 'isolated-test-authentication-secret' })
  vi.stubGlobal('ensureServerAuth', () => auth)
  return restAuth
}
