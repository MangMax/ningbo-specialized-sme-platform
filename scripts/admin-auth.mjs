import { randomUUID } from 'node:crypto'
import { readFileSync, writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { hashPassword } from 'better-auth/crypto'
import { and, count, eq, sql } from 'drizzle-orm'

const BOOTSTRAP_LOCK_ID = 742094801

const require = createRequire(import.meta.url)
const { createJiti } = createRequire(require.resolve('nuxt/package.json'))('jiti')
const jiti = createJiti(import.meta.url, { fsCache: false })

const { usePostgresAuthDb, closePostgresAuthDb } = await jiti.import('../db/postgresql/auth-client.ts')
const { authAccount, authApiKey, authSession, authUser } = await jiti.import('../db/postgresql/auth-tables.ts')
const { createPostgresLogStorage } = await jiti.import('../layers/core/lib/logging/postgres-storage.ts')
const { LOG_DEFAULTS } = await jiti.import('../layers/core/lib/logging/contract.ts')
const { createStandaloneBetterAuth } = await jiti.import('../layers/core/server/utils/auth-options.ts')
const { isAuthApiKeyPreset, matchApiKeyPreset, parseStoredPermissions } = await jiti.import('../layers/core/server/utils/auth-contract.ts')
const { createAdminApiKey } = await jiti.import('../layers/core/server/utils/auth-api-keys.ts')

function parseArgs(argv) {
  const [command, ...rest] = argv
  const flags = new Map()
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i]
    if (!token.startsWith('--')) throw new Error(`Unexpected argument: ${token}`)
    const key = token.slice(2)
    if (key === 'password') {
      throw new Error('Plaintext --password flag is forbidden; use hidden TTY input or --password-fd <fd>')
    }
    const next = rest[i + 1]
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`Missing value for --${key}`)
    }
    flags.set(key, next)
    i++
  }
  return { command, flags }
}

function normalizeEmail(raw) {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Valid --email is required')
  }
  return email
}

function normalizeName(raw) {
  const name = typeof raw === 'string' ? raw.trim() : ''
  if (!name || name.length > 100 || /[\r\n]/.test(name)) {
    throw new Error('Valid --name (1..100 chars, single line) is required')
  }
  return name
}

async function readHiddenTtyPassword(promptText) {
  if (!process.stdin.isTTY) {
    throw new Error('Interactive TTY required when --password-fd is not provided')
  }
  process.stderr.write(promptText)
  process.stdin.setRawMode(true)
  process.stdin.resume()
  process.stdin.setEncoding('utf8')
  return await new Promise((resolve, reject) => {
    let value = ''
    const cleanup = () => {
      process.stdin.removeListener('data', onData)
      process.stdin.setRawMode(false)
      process.stdin.pause()
      process.stderr.write('\n')
    }
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          cleanup()
          reject(new Error('Aborted'))
          return
        }
        if (ch === '\r' || ch === '\n') {
          cleanup()
          resolve(value)
          return
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1)
        } else {
          value += ch
        }
      }
    }
    process.stdin.on('data', onData)
  })
}

async function readPassword(flags) {
  const fdRaw = flags.get('password-fd')
  let password
  if (fdRaw !== undefined) {
    const fd = Number.parseInt(fdRaw, 10)
    if (!Number.isInteger(fd) || fd < 0) throw new Error('--password-fd must be a non-negative integer')
    password = readFileSync(fd, 'utf8').replace(/\r?\n$/, '')
  } else {
    password = await readHiddenTtyPassword('Password: ')
  }
  if (password.length < 8 || password.length > 128) {
    throw new Error('Password must be 8..128 characters')
  }
  return password
}

let auditRuntime = null

function resolveAuditLogUrl() {
  return process.env.NUXT_POSTGRES_LOG_URL || process.env.NUXT_POSTGRES_DIRECTORY_URL || ''
}

function getAuditLogStorage() {
  const connectionString = resolveAuditLogUrl()
  if (!connectionString) return null
  const schemaName = process.env.NUXT_POSTGRES_LOG_SCHEMA || 'runtime_logs'
  if (auditRuntime && (auditRuntime.url !== connectionString || auditRuntime.schemaName !== schemaName)) {
    const stale = auditRuntime.storage
    auditRuntime = null
    void stale.close().catch(() => {})
  }
  if (!auditRuntime) {
    auditRuntime = {
      url: connectionString,
      schemaName,
      storage: createPostgresLogStorage(connectionString, LOG_DEFAULTS.maxEventBytes, 5000, false, schemaName),
    }
  }
  return auditRuntime.storage
}

async function closeAuditLogDb() {
  const storage = auditRuntime?.storage
  auditRuntime = null
  await storage?.close()
}

function classifyAuditError(error) {
  const code = error && typeof error === 'object'
    ? (error.code ?? error.cause?.code)
    : undefined
  if (code === 'storage_full' || code === '53100') return 'audit_log_storage_full'
  if (code === 'storage_readonly' || code === '25006') return 'audit_log_readonly'
  if (code === '42501') return 'audit_log_permission_denied'
  if (code === '42P01' || code === '3F000') return 'audit_log_schema_missing'
  return 'audit_log_unavailable'
}

function reportAuditFailure({ operation, errorCode, committed }) {
  if (committed === true) {
    process.stderr.write(
      `WARNING: Audit log write failed (${errorCode}); the ${operation} auth change WAS ALREADY COMMITTED. Do NOT retry this command without verifying current state.\n`,
    )
    return
  }
  if (committed === 'readonly') {
    process.stderr.write(
      `WARNING: Audit log write failed (${errorCode}); read-only ${operation} completed with no auth change.\n`,
    )
    return
  }
  process.stderr.write(
    `WARNING: Audit log write failed (${errorCode}); no auth change was committed.\n`,
  )
}

async function writeAuditLog({ operation, outcome, userId, keyId, errorCode, committed }) {
  const storage = getAuditLogStorage()
  if (!storage) {
    const safeCode = 'audit_log_url_missing'
    reportAuditFailure({ operation, errorCode: safeCode, committed })
    return { ok: false, errorCode: safeCode }
  }
  const id = randomUUID()
  const timestamp = new Date().toISOString()
  const detail = {
    id,
    timestamp,
    level: outcome === 'success' ? 'info' : 'warn',
    source: 'auth',
    module: 'core',
    operation,
    outcome,
    ...(userId ? { resourceType: 'auth_user', resourceId: userId } : {}),
    ...(keyId ? { resourceType: 'auth_api_key', resourceId: keyId } : {}),
    ...(errorCode ? { errorCode } : {}),
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 5000)
  try {
    const res = await storage.execute('write_auth_audit', detail, Date.now(), controller.signal)
    if (!res || res.stored !== 1) {
      const safeCode = res?.code ? `audit_log_${res.code}` : 'audit_log_unavailable'
      reportAuditFailure({ operation, errorCode: safeCode, committed })
      return { ok: false, errorCode: safeCode }
    }
    return { ok: true }
  } catch (error) {
    const safeCode = classifyAuditError(error)
    reportAuditFailure({ operation, errorCode: safeCode, committed })
    return { ok: false, errorCode: safeCode }
  } finally {
    clearTimeout(timer)
  }
}

function emitSuccessResult(payload, audit, { committed = true } = {}) {
  process.stdout.write(JSON.stringify({
    ok: true,
    ...payload,
    ...(committed === 'readonly' ? {} : { committed }),
    auditRecorded: audit.ok,
    ...(audit.ok ? {} : { auditError: audit.errorCode }),
  }) + '\n')
  if (!audit.ok) {
    process.exitCode = 2
  }
}

async function acquireAdminBootstrapLock(tx) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${BOOTSTRAP_LOCK_ID})`)
}

async function findAdminByEmail(db, email) {
  const [user] = await db
    .select({ id: authUser.id, email: authUser.email, name: authUser.name, role: authUser.role, banned: authUser.banned })
    .from(authUser)
    .where(eq(authUser.email, email))
    .limit(1)
  return user ?? null
}

async function run() {
  const { command, flags } = parseArgs(process.argv.slice(2))
  if (!command) {
    throw new Error('Usage: node scripts/admin-auth.mjs <bootstrap|create-admin|reset-password|disable-admin|enable-admin|revoke-sessions|list-api-keys|revoke-api-key|create-api-key> [options]')
  }

  const noopLogger = { logQuery() {} }
  const db = usePostgresAuthDb(noopLogger)

  if (command === 'bootstrap') {
    const email = normalizeEmail(flags.get('email'))
    const name = normalizeName(flags.get('name'))
    const password = await readPassword(flags)
    const passwordHash = await hashPassword(password)
    const now = new Date()
    const userId = randomUUID()
    const accountId = randomUUID()

    const outcome = await db.transaction(async (tx) => {
      await acquireAdminBootstrapLock(tx)
      const [existing] = await tx
        .select({ total: count() })
        .from(authUser)
        .where(eq(authUser.role, 'admin'))
      if (Number(existing?.total ?? 0) > 0) {
        return { created: false }
      }
      await tx.insert(authUser).values({
        id: userId,
        name,
        email,
        emailVerified: true,
        image: null,
        createdAt: now,
        updatedAt: now,
        role: 'admin',
        banned: false,
      })
      await tx.insert(authAccount).values({
        id: accountId,
        accountId: userId,
        providerId: 'credential',
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      })
      return { created: true, userId }
    })

    if (!outcome.created) {
      await writeAuditLog({ operation: 'auth.cli.bootstrap', outcome: 'denied', errorCode: 'admin_already_exists', committed: false })
      process.stderr.write('Administrator already exists; use `create-admin` to provision additional admin accounts.\n')
      process.exitCode = 1
      return
    }

    const audit = await writeAuditLog({ operation: 'auth.cli.bootstrap', outcome: 'success', userId, committed: true })
    emitSuccessResult({ command, userId }, audit, { committed: true })
    return
  }

  if (command === 'create-admin') {
    const email = normalizeEmail(flags.get('email'))
    const name = normalizeName(flags.get('name'))
    const password = await readPassword(flags)
    const passwordHash = await hashPassword(password)
    const now = new Date()
    const userId = randomUUID()
    const accountId = randomUUID()

    const outcome = await db.transaction(async (tx) => {
      await acquireAdminBootstrapLock(tx)
      const [existing] = await tx
        .select({ total: count() })
        .from(authUser)
        .where(eq(authUser.role, 'admin'))
      if (Number(existing?.total ?? 0) === 0) {
        return { created: false, reason: 'bootstrap_required' }
      }
      await tx.insert(authUser).values({
        id: userId,
        name,
        email,
        emailVerified: true,
        image: null,
        createdAt: now,
        updatedAt: now,
        role: 'admin',
        banned: false,
      })
      await tx.insert(authAccount).values({
        id: accountId,
        accountId: userId,
        providerId: 'credential',
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      })
      return { created: true, userId }
    })

    if (!outcome.created) {
      await writeAuditLog({ operation: 'auth.cli.create_admin', outcome: 'denied', errorCode: 'bootstrap_required', committed: false })
      process.stderr.write('Initial administrator has not been bootstrapped yet; run `bootstrap` first.\n')
      process.exitCode = 1
      return
    }

    const audit = await writeAuditLog({ operation: 'auth.cli.create_admin', outcome: 'success', userId, committed: true })
    emitSuccessResult({ command, userId }, audit, { committed: true })
    return
  }

  if (command === 'reset-password') {
    const email = normalizeEmail(flags.get('email'))
    const target = await findAdminByEmail(db, email)
    if (!target || target.role !== 'admin') {
      await writeAuditLog({ operation: 'auth.cli.reset_password', outcome: 'denied', errorCode: 'admin_not_found', committed: false })
      throw new Error('Target admin account not found')
    }
    const password = await readPassword(flags)
    const passwordHash = await hashPassword(password)
    const now = new Date()

    const revokedSessions = await db.transaction(async (tx) => {
      const updated = await tx
        .update(authAccount)
        .set({ password: passwordHash, updatedAt: now })
        .where(and(eq(authAccount.userId, target.id), eq(authAccount.providerId, 'credential')))
        .returning({ id: authAccount.id })
      if (!updated.length) {
        await tx.insert(authAccount).values({
          id: randomUUID(),
          accountId: target.id,
          providerId: 'credential',
          userId: target.id,
          password: passwordHash,
          createdAt: now,
          updatedAt: now,
        })
      }
      const deleted = await tx
        .delete(authSession)
        .where(eq(authSession.userId, target.id))
        .returning({ id: authSession.id })
      return deleted.length
    })

    const audit = await writeAuditLog({ operation: 'auth.cli.reset_password', outcome: 'success', userId: target.id, committed: true })
    emitSuccessResult({ command, userId: target.id, revokedSessions }, audit, { committed: true })
    return
  }

  if (command === 'disable-admin') {
    const email = normalizeEmail(flags.get('email'))
    const target = await findAdminByEmail(db, email)
    if (!target || target.role !== 'admin') {
      await writeAuditLog({ operation: 'auth.cli.disable_admin', outcome: 'denied', errorCode: 'admin_not_found', committed: false })
      throw new Error('Target admin account not found')
    }
    const now = new Date()
    const stats = await db.transaction(async (tx) => {
      await tx.update(authUser).set({ banned: true, updatedAt: now }).where(eq(authUser.id, target.id))
      const sessions = await tx.delete(authSession).where(eq(authSession.userId, target.id)).returning({ id: authSession.id })
      const keys = await tx
        .update(authApiKey)
        .set({ enabled: false, updatedAt: now })
        .where(eq(authApiKey.referenceId, target.id))
        .returning({ id: authApiKey.id })
      return { revokedSessions: sessions.length, disabledKeys: keys.length }
    })

    const audit = await writeAuditLog({ operation: 'auth.cli.disable_admin', outcome: 'success', userId: target.id, committed: true })
    emitSuccessResult({ command, userId: target.id, ...stats }, audit, { committed: true })
    return
  }

  if (command === 'enable-admin') {
    const email = normalizeEmail(flags.get('email'))
    const target = await findAdminByEmail(db, email)
    if (!target || target.role !== 'admin') {
      await writeAuditLog({ operation: 'auth.cli.enable_admin', outcome: 'denied', errorCode: 'admin_not_found', committed: false })
      throw new Error('Target admin account not found')
    }
    await db.update(authUser).set({ banned: false, updatedAt: new Date() }).where(eq(authUser.id, target.id))
    const audit = await writeAuditLog({ operation: 'auth.cli.enable_admin', outcome: 'success', userId: target.id, committed: true })
    emitSuccessResult({ command, userId: target.id }, audit, { committed: true })
    return
  }

  if (command === 'revoke-sessions') {
    const email = normalizeEmail(flags.get('email'))
    const target = await findAdminByEmail(db, email)
    if (!target || target.role !== 'admin') {
      await writeAuditLog({ operation: 'auth.cli.revoke_sessions', outcome: 'denied', errorCode: 'admin_not_found', committed: false })
      throw new Error('Target admin account not found')
    }
    const deleted = await db
      .delete(authSession)
      .where(eq(authSession.userId, target.id))
      .returning({ id: authSession.id })
    const audit = await writeAuditLog({ operation: 'auth.cli.revoke_sessions', outcome: 'success', userId: target.id, committed: true })
    emitSuccessResult({ command, userId: target.id, revokedSessions: deleted.length }, audit, { committed: true })
    return
  }

  if (command === 'list-api-keys') {
    const emailFlag = flags.get('email')
    let targetUserId = null
    if (emailFlag !== undefined) {
      const target = await findAdminByEmail(db, normalizeEmail(emailFlag))
      if (!target) throw new Error('Target admin account not found')
      targetUserId = target.id
    }
    const baseQuery = db
      .select({
        id: authApiKey.id,
        userId: authApiKey.referenceId,
        name: authApiKey.name,
        start: authApiKey.start,
        prefix: authApiKey.prefix,
        permissions: authApiKey.permissions,
        enabled: authApiKey.enabled,
        expiresAt: authApiKey.expiresAt,
        lastRequest: authApiKey.lastRequest,
        createdAt: authApiKey.createdAt,
      })
      .from(authApiKey)
    const rows = targetUserId ? await baseQuery.where(eq(authApiKey.referenceId, targetUserId)) : await baseQuery
    const items = rows.map((row) => {
      const permissions = parseStoredPermissions(row.permissions)
      return {
        id: row.id,
        userId: row.userId,
        name: row.name,
        start: row.start,
        prefix: row.prefix,
        preset: matchApiKeyPreset(permissions),
        enabled: row.enabled,
        expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
        lastRequest: row.lastRequest ? row.lastRequest.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      }
    })
    const audit = await writeAuditLog({ operation: 'auth.cli.list_api_keys', outcome: 'success', userId: targetUserId ?? undefined, committed: 'readonly' })
    emitSuccessResult({ command, items }, audit, { committed: 'readonly' })
    return
  }

  if (command === 'revoke-api-key') {
    const keyId = flags.get('id')?.trim() ?? ''
    if (!keyId) throw new Error('--id is required')
    const updated = await db
      .update(authApiKey)
      .set({ enabled: false, updatedAt: new Date() })
      .where(eq(authApiKey.id, keyId))
      .returning({ id: authApiKey.id, userId: authApiKey.referenceId })
    if (!updated.length) {
      await writeAuditLog({ operation: 'auth.cli.revoke_api_key', outcome: 'denied', keyId, errorCode: 'key_not_found', committed: false })
      throw new Error('API key not found')
    }
    const audit = await writeAuditLog({ operation: 'auth.cli.revoke_api_key', outcome: 'success', userId: updated[0].userId, keyId, committed: true })
    emitSuccessResult({ command, keyId }, audit, { committed: true })
    return
  }

  if (command === 'create-api-key') {
    const email = normalizeEmail(flags.get('email'))
    const name = normalizeName(flags.get('name'))
    const preset = flags.get('preset')
    if (!isAuthApiKeyPreset(preset)) throw new Error('Valid --preset is required')
    const expiresDaysRaw = flags.get('expires-days')
    let expiresInSeconds = null
    if (expiresDaysRaw !== undefined) {
      const days = Number.parseInt(expiresDaysRaw, 10)
      if (!Number.isInteger(days) || days < 1 || days > 3650) {
        throw new Error('--expires-days must be an integer between 1 and 3650')
      }
      expiresInSeconds = days * 24 * 60 * 60
    }
    const target = await findAdminByEmail(db, email)
    if (!target || target.role !== 'admin' || target.banned) {
      await writeAuditLog({ operation: 'auth.cli.create_api_key', outcome: 'denied', errorCode: 'admin_unavailable', committed: false })
      throw new Error('Active admin account not found')
    }
    const auth = createStandaloneBetterAuth({ db })
    const created = await createAdminApiKey(auth, {
      userId: target.id,
      name,
      preset,
      expiresInSeconds,
    })
    const audit = await writeAuditLog({ operation: 'auth.cli.create_api_key', outcome: 'success', userId: target.id, keyId: created.id, committed: true })

    const outputFdRaw = flags.get('output-fd')
    if (outputFdRaw !== undefined) {
      const outputFd = Number.parseInt(outputFdRaw, 10)
      if (!Number.isInteger(outputFd) || outputFd < 0) throw new Error('--output-fd must be a non-negative integer')
      writeSync(outputFd, JSON.stringify({ id: created.id, key: created.key }) + '\n')
      emitSuccessResult({
        command,
        id: created.id,
        name: created.name,
        start: created.start,
        prefix: created.prefix,
        preset: created.preset,
        expiresAt: created.expiresAt,
      }, audit, { committed: true })
    } else {
      emitSuccessResult({
        command,
        id: created.id,
        name: created.name,
        start: created.start,
        prefix: created.prefix,
        preset: created.preset,
        expiresAt: created.expiresAt,
        key: created.key,
      }, audit, { committed: true })
    }
    return
  }

  throw new Error(`Unknown command: ${command}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await run()
  } catch (error) {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n')
    process.exitCode = 1
  } finally {
    await Promise.allSettled([closeAuditLogDb(), closePostgresAuthDb()])
  }
}
