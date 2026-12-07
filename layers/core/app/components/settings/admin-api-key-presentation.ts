import type { AuthApiKeyPreset, AuthPermissionMap } from '#core/lib/admin-api-key-contract'

export const apiKeyPresetLabels = {
  rest_readonly: 'REST 只读',
  rest_automation: 'REST 自动化',
  mcp_readonly: 'MCP 只读',
  mcp_ingestion: 'MCP 采集',
  ops_logs_read: '运维日志只读',
} satisfies Record<AuthApiKeyPreset, string>

const resourceLabels = new Map([
  ['business', '业务'],
  ['files', '文件'],
  ['jobs', '任务'],
  ['logs', '日志'],
])
const actionLabels = new Map([['read', '读'], ['write', '写']])

export function formatApiKeyChannels(permissions: AuthPermissionMap) {
  return permissions.surface?.map(surface => surface.toUpperCase()).join(' + ') || '无'
}

export function formatApiKeyChannelPreset(permissions: AuthPermissionMap, preset: AuthApiKeyPreset | null) {
  const channel = formatApiKeyChannels(permissions)
  if (!preset) return channel
  const label = apiKeyPresetLabels[preset]
  return label.startsWith(channel) ? label : `${channel} · ${label}`
}

export function formatAdminActions(permissions: AuthPermissionMap) {
  return Object.entries(permissions)
    .filter(([resource, actions]) => resource !== 'surface' && actions.length)
    .map(([resource, actions]) =>
      `${resourceLabels.get(resource) ?? resource}${actions.map(action => actionLabels.get(action) ?? action).join('/')}`,
    ).join('、') || '无'
}

const expiryFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short', hour12: false,
})

export function formatApiKeyExpiry(expiresAt: string | null) {
  return expiresAt ? expiryFormatter.format(new Date(expiresAt)) : '长期有效'
}
