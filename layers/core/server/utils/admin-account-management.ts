import { hashPassword } from 'better-auth/crypto'
import { and, asc, eq, gt, ne } from 'drizzle-orm'
import { type H3Event, assertBodySize, readBody } from 'nitro/h3'
import { z } from 'zod'
import { withAdminAccountLock, insertAdminAccount, setAdminDisabled } from '../../../../db/postgresql/admin-accounts'
import { usePostgresAuthDb } from '../../../../db/postgresql/auth-client'
import { authAccount, authSession, authUser } from '../../../../db/postgresql/auth-tables'
import { applicationLogs, requestLogContext } from '../../lib/logging'
import { requireRestAdminPrincipal } from './auth-principal'

const accountCommand = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    name: z.string().trim().min(1).max(100).regex(/^[^\r\n]+$/),
    email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
    password: z.string().min(8).max(128),
  }),
  z.strictObject({
    action: z.enum(['disable', 'restore']),
    id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/),
  }),
])

const accountSummary = {
  id: authUser.id,
  name: authUser.name,
  email: authUser.email,
  banned: authUser.banned,
  accountManager: authUser.accountManager,
}

function json(status: number, data: unknown) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } })
}

export async function manageAdminAccounts(event: H3Event, write: boolean) {
  const auth = await requireRestAdminPrincipal(event, { requireSession: true, csrf: write })
  if (!auth.ok) return auth.response
  const principal = auth.principal
  const db = usePostgresAuthDb()

  const checkSession = (reader: Pick<typeof db, 'select'>) => reader.select({ id: authSession.id, accountManager: authUser.accountManager })
    .from(authSession).innerJoin(authUser, eq(authSession.userId, authUser.id))
    .where(and(
      eq(authSession.id, principal.sessionId ?? ''), eq(authUser.id, principal.id),
      gt(authSession.expiresAt, new Date()), eq(authUser.role, 'admin'), eq(authUser.banned, false),
    )).limit(1)

  if (!write) {
    // The same database statement checks the reader's current eligibility and projects the list.
    const manager = checkSession(db).as('current_manager')
    const items = await db.select(accountSummary).from(authUser)
      .innerJoin(manager, eq(manager.accountManager, true))
      .where(eq(authUser.role, 'admin')).orderBy(asc(authUser.email))
    if (!items.length) return json(403, { error: { code: 'account_management_required' } })
    return json(200, { items })
  }

  const [current] = await checkSession(db)
  if (!current) return json(401, { error: { code: 'unauthorized' } })
  const parsed = await readAccountCommand(event)
  if (!parsed.success) {
    return current.accountManager
      ? json(400, { error: { code: 'invalid_account_input' } })
      : json(403, { error: { code: 'account_management_required' } })
  }
  const command = parsed.data
  const passwordHash = current.accountManager && command.action === 'create'
    ? await hashPassword(command.password)
    : null

  const result = await withAdminAccountLock(db, async tx => {
    const [actor] = await checkSession(tx).for('share')
    const [target] = command.action === 'create' ? [] : await tx.select(accountSummary)
      .from(authUser).where(and(eq(authUser.id, command.id), eq(authUser.role, 'admin'))).limit(1)
    const targetId = target?.id
    if (!actor) return { status: 401, code: 'unauthorized', targetId }
    if (!actor.accountManager) return { status: 403, code: 'account_management_required', targetId }

    if (command.action === 'create') {
      // A grant that arrived after the initial check can take effect on the next request.
      if (!passwordHash) return { status: 403, code: 'account_management_required' }
      const created = await insertAdminAccount(tx, { email: command.email, name: command.name, passwordHash })
      if (created) return { status: 201, targetId: created }
      const [existing] = await tx.select({ id: authUser.id }).from(authUser)
        .where(eq(authUser.email, command.email)).limit(1)
      return { status: 409, code: 'admin_email_exists', targetId: existing?.id }
    }
    if (!target) return { status: 404, code: 'admin_not_found' }
    if (target.id === principal.id) return { status: 409, code: 'admin_self_change', targetId }
    const disable = command.action === 'disable'
    if (target.banned === disable) return { status: 409, code: 'admin_state_changed', targetId }

    if (disable) {
      const [remaining] = await tx.select({ id: authUser.id }).from(authUser)
        .innerJoin(authAccount, and(
          eq(authAccount.userId, authUser.id), eq(authAccount.accountId, authUser.id),
          eq(authAccount.providerId, 'credential'), ne(authAccount.password, ''),
        )).where(and(
          eq(authUser.role, 'admin'), eq(authUser.accountManager, true),
          eq(authUser.banned, false), ne(authUser.id, target.id),
        )).limit(1)
      if (!remaining) return { status: 409, code: 'last_login_capable_manager', targetId }
    }

    await setAdminDisabled(tx, target.id, disable)
    return { status: 200, targetId }
  })

  const success = result.status < 300
  const auditId = await recordAccountAudit(event, command.action, result.targetId, result.code)
  return success
    ? json(result.status, { id: result.targetId, auditId, auditRecorded: auditId !== null })
    : json(result.status, { error: { code: result.code } })
}

async function readAccountCommand(event: H3Event) {
  let body: unknown
  try {
    assertBodySize(event, 4096)
    body = await readBody(event)
  } catch {
    body = null
  }
  return accountCommand.safeParse(body)
}

async function recordAccountAudit(event: H3Event, action: string, targetId?: string, errorCode?: string) {
  try {
    return await applicationLogs().writeAuthAudit({
      module: 'core', source: 'auth', operation: 'auth.account.' + action,
      level: errorCode ? 'warn' : 'info', outcome: errorCode ? 'denied' : 'success',
      ...requestLogContext(event),
      ...(targetId ? { resourceType: 'auth_user', resourceId: targetId } : {}),
      errorCode,
    })
  } catch {
    return null
  }
}
