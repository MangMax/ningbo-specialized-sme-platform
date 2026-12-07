import { definePlugin } from 'nitro'
import { closePostgresAuthDb } from '../../../../db/postgresql/auth-client'
import { cleanupExpiredAuthVerifications } from '../utils/auth-options'

export default definePlugin((nitroApp) => {
  nitroApp.hooks.hook('close', async () => {
    await closePostgresAuthDb()
  })
  if (!process.env.NUXT_POSTGRES_AUTH_URL && !process.env.NUXT_POSTGRES_DIRECTORY_URL) return
  void cleanupExpiredAuthVerifications().catch(() => {
    // Non-fatal at startup (e.g. before DB is initialized or during build).
  })
})
