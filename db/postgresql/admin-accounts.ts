import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { usePostgresAuthDb } from './auth-client'
import { authAccount, authApiKey, authSession, authUser } from './auth-tables'

type AuthDb = ReturnType<typeof usePostgresAuthDb>
type AuthTransaction = Parameters<Parameters<AuthDb['transaction']>[0]>[0]

export function withAdminAccountLock<T>(db: AuthDb, run: (tx: AuthTransaction) => Promise<T>) {
  return db.transaction(async tx => {
    // Drizzle 0.45 has no transaction-scoped advisory lock builder.
    // Keep the existing bootstrap lock so CLI and browser writes share the order.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${742094801})`)
    return run(tx)
  })
}

export async function insertAdminAccount(
  tx: AuthTransaction,
  input: { email: string; name: string; passwordHash: string },
) {
  const { email, name, passwordHash } = input
  const id = randomUUID()
  const now = new Date()
  const [user] = await tx.insert(authUser).values({
    id, name, email, emailVerified: true, createdAt: now, updatedAt: now, role: 'admin',
  }).onConflictDoNothing({ target: authUser.email }).returning({ id: authUser.id })
  if (!user) return null
  await tx.insert(authAccount).values({
    id: randomUUID(), accountId: id, providerId: 'credential',
    userId: id, password: passwordHash, createdAt: now, updatedAt: now,
  })
  return id
}

export async function setAdminDisabled(tx: AuthTransaction, userId: string, banned: boolean) {
  const now = new Date()
  await tx.update(authUser).set({ banned, updatedAt: now })
    .where(and(eq(authUser.id, userId), eq(authUser.role, 'admin')))
  if (!banned) return { revokedSessions: 0, disabledKeys: 0 }
  const sessions = await tx.delete(authSession).where(eq(authSession.userId, userId))
  const keys = await tx.update(authApiKey).set({ enabled: false, updatedAt: now })
    .where(and(eq(authApiKey.referenceId, userId), eq(authApiKey.enabled, true)))
  return { revokedSessions: sessions.rowCount ?? 0, disabledKeys: keys.rowCount ?? 0 }
}
