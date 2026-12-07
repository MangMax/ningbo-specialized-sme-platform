export type AuthPermissionMap = Record<string, string[]>

export const FULL_ADMIN_SESSION_PERMISSIONS: Readonly<AuthPermissionMap> = Object.freeze({
  surface: ['rest', 'mcp'],
  business: ['read', 'write'],
  files: ['read', 'write'],
  jobs: ['read', 'write'],
  logs: ['read', 'write'],
})

export const AUTH_API_KEY_PRESETS = {
  mcp_readonly: {
    prefix: 'nbmcp_',
    permissions: {
      surface: ['mcp'],
      business: ['read'],
      files: ['read'],
      jobs: ['read'],
    },
  },
  mcp_ingestion: {
    prefix: 'nbmcp_',
    permissions: {
      surface: ['mcp'],
      business: ['read', 'write'],
      files: ['read', 'write'],
      jobs: ['read', 'write'],
    },
  },
  rest_readonly: {
    prefix: 'nbrest_',
    permissions: {
      surface: ['rest'],
      business: ['read'],
      files: ['read'],
      jobs: ['read'],
    },
  },
  rest_automation: {
    prefix: 'nbrest_',
    permissions: {
      surface: ['rest'],
      business: ['read', 'write'],
      files: ['read', 'write'],
      jobs: ['read', 'write'],
    },
  },
  ops_logs_read: {
    prefix: 'nblogs_',
    permissions: {
      surface: ['rest', 'mcp'],
      logs: ['read'],
    },
  },
} as const satisfies Record<string, { prefix: string; permissions: AuthPermissionMap }>

export type AuthApiKeyPreset = keyof typeof AUTH_API_KEY_PRESETS

export interface PublicApiKeySummary {
  id: string
  name: string | null
  start: string | null
  prefix: string | null
  preset: AuthApiKeyPreset | null
  permissions: AuthPermissionMap
  expiresAt: string | null
  lastRequest: string | null
  enabled: boolean
  createdAt: string
}

export interface CreatedApiKeyResponse extends PublicApiKeySummary {
  key: string
}
