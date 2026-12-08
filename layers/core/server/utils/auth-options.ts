import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { APIError } from 'better-auth/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { apiKey } from '@better-auth/api-key'
import { eq, lt } from 'drizzle-orm'
import { usePostgresAuthDb } from '../../../../db/postgresql/auth-client'
import { authDrizzleSchema, authUser, authVerification } from '../../../../db/postgresql/auth-tables'
import {
  API_KEY_RATE_LIMIT_WINDOW_MS,
  DISABLED_AUTH_PATHS,
  SESSION_EXPIRES_IN_SECONDS,
  SESSION_UPDATE_AGE_SECONDS,
  resolveApiKeyRpm,
  resolveAuthTrustedOrigins,
  sanitizeUserAgent,
  shouldUseSecureAuthCookies,
} from './auth-contract'

export function createBetterAuthOptions(options: {
  db?: ReturnType<typeof usePostgresAuthDb>
  useSecureCookies?: boolean
} = {}) {
  const db = options.db ?? usePostgresAuthDb()
  const maxRequests = resolveApiKeyRpm()
  const trustedOrigins = resolveAuthTrustedOrigins()
  const useSecureCookies = options.useSecureCookies ?? shouldUseSecureAuthCookies()

  return {
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: authDrizzleSchema,
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
    },
    user: {
      additionalFields: {
        role: {
          type: 'string',
          required: true,
          defaultValue: 'user',
          input: false,
        },
        accountManager: {
          type: 'boolean',
          required: true,
          defaultValue: false,
          input: false,
        },
        banned: {
          type: 'boolean',
          required: true,
          defaultValue: false,
          input: false,
        },
      },
    },
    session: {
      expiresIn: SESSION_EXPIRES_IN_SECONDS,
      updateAge: SESSION_UPDATE_AGE_SECONDS,
      cookieCache: {
        enabled: false,
      },
    },
    advanced: {
      useSecureCookies,
    },
    rateLimit: {
      enabled: true,
      storage: 'memory',
      window: 60,
      max: 120,
      customRules: {
        '/sign-in/email': { window: 60, max: 20 },
        '/change-password': { window: 60, max: 10 },
      },
    },
    disabledPaths: [...DISABLED_AUTH_PATHS],
    ...(trustedOrigins.length ? { trustedOrigins } : {}),
    databaseHooks: {
      user: {
        create: {
          before: async () => {
            throw new APIError('FORBIDDEN', {
              message: 'Sign up is disabled',
            })
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const authDb = usePostgresAuthDb()
            const [user] = await authDb
              .select({ id: authUser.id, role: authUser.role, banned: authUser.banned })
              .from(authUser)
              .where(eq(authUser.id, session.userId))
              .limit(1)
            if (!user || user.role !== 'admin' || user.banned) {
              throw new APIError('UNAUTHORIZED', {
                code: 'INVALID_EMAIL_OR_PASSWORD',
                message: 'Invalid email or password',
              })
            }
            return {
              data: {
                ...session,
                ipAddress: null,
                userAgent: sanitizeUserAgent(session.userAgent),
              },
            }
          },
        },
      },
    },
    plugins: [
      apiKey({
        enableSessionForAPIKeys: false,
        enableMetadata: false,
        disableKeyHashing: false,
        maximumNameLength: 100,
        rateLimit: {
          enabled: true,
          timeWindow: API_KEY_RATE_LIMIT_WINDOW_MS,
          maxRequests,
        },
      }),
    ],
  } satisfies BetterAuthOptions
}

export function createStandaloneBetterAuth(
  overrides: Partial<BetterAuthOptions> & { db?: ReturnType<typeof usePostgresAuthDb> } = {},
) {
  const { db, ...authOverrides } = overrides
  const secret = authOverrides.secret
    ?? process.env.NUXT_BETTER_AUTH_SECRET
    ?? process.env.BETTER_AUTH_SECRET
  const baseURL = authOverrides.baseURL
    ?? process.env.NUXT_PUBLIC_SITE_URL
    ?? 'http://127.0.0.1:3000'
  return betterAuth({
    ...createBetterAuthOptions({ db }),
    ...(secret ? { secret } : {}),
    baseURL,
    ...authOverrides,
  })
}

export async function cleanupExpiredAuthVerifications(now = new Date()): Promise<number> {
  const db = usePostgresAuthDb()
  const deleted = await db
    .delete(authVerification)
    .where(lt(authVerification.expiresAt, now))
    .returning({ id: authVerification.id })
  return deleted.length
}
