import { createHash, timingSafeEqual } from 'node:crypto'

// Still used by the logging adapter until its migration.
export const API_TOKEN_HEADERS = ['authorization', 'x-api-token'] as const

export type ApiAuthReason =
  /** 带了 token 且匹配。 */
  | 'authorized'
  /** 服务端**没配** `NUXT_API_TOKEN` —— 写/任务类整体关闭。 */
  | 'no-token-configured'
  /** 服务端配了,但请求没带。 */
  | 'token-missing'
  /** 带了,但不匹配。 */
  | 'token-invalid'

export interface ApiAuthState {
  /** 本次请求是否可以做**写/任务类**操作。 */
  writeAuthorized: boolean
  reason: ApiAuthReason
}

export function readApiToken(
  headers: Record<string, string | undefined> | undefined,
): string | null {
  for (const name of API_TOKEN_HEADERS) {
    const raw = headers?.[name]
    if (typeof raw !== 'string') continue
    const value = raw.trim()
    if (!value) continue
    if (/^bearer$/i.test(value)) continue
    const bearer = /^bearer\s+(.*)$/i.exec(value)
    const token = (bearer ? bearer[1]! : value).trim()
    if (token) return token
  }
  return null
}

function tokenMatches(given: string | null, configured: string | null | undefined): boolean {
  if (!given || !configured) return false
  const a = createHash('sha256').update(given, 'utf8').digest()
  const b = createHash('sha256').update(configured, 'utf8').digest()
  return timingSafeEqual(a, b)
}
export function resolveApiAuth(input: {
  given: string | null
  configured: string | null | undefined
}): ApiAuthState {
  if (!input.configured) return { writeAuthorized: false, reason: 'no-token-configured' }
  if (!input.given) return { writeAuthorized: false, reason: 'token-missing' }
  // 比较沿用票 18 的恒定时间实现(先 SHA-256 再比,长度不等也走完整比较)。
  if (!tokenMatches(input.given, input.configured)) {
    return { writeAuthorized: false, reason: 'token-invalid' }
  }
  return { writeAuthorized: true, reason: 'authorized' }
}

/** 鉴权失败时的中文文案。四种情形分开说 —— 让人一眼看出该去改哪里。 */
export function unauthorizedApiMessage(reason: ApiAuthReason): string {
  switch (reason) {
    case 'no-token-configured':
      return '写/任务类接口未启用:服务端没有配置 NUXT_API_TOKEN。只读接口不受影响。'
    case 'token-missing':
      return '需要鉴权:请求未带 token(Authorization: Bearer <token> 或 X-API-Token)。'
    case 'token-invalid':
      return '需要鉴权:提供的 token 不匹配。'
    default:
      return '需要鉴权。'
  }
}

/**
 * **密钥不进 spec** 的判据(票 19 硬约束)。
 *
 * spec 是从各路由的 `defineRouteMeta({ openAPI })` 抽出来的,那些块是**源码**、
 * 也会被人复制粘贴 —— 一旦有人把真 token 当 `example` 写进去,`/_openapi.json`
 * 就成了密钥的公开副本。这条判据把「spec 里有没有出现这个密钥」变成一个可测的函数,
 * 而不是靠人肉 review。
 *
 * 空 / 未配置的 token 一律返回 `false`(空串在 JSON 里到处都是,拿它比会全是误报)。
 * 只做**字面包含**(不做正则/模糊匹配):密钥是随机串,出现了就是出现了,
 * 不需要「像不像」的判断 —— 而模糊匹配会把 `Bearer <token>` 这种**占位文案**
 * 也判成泄露,那条判据就没人会去修了。
 */
export function specLeaksToken(spec: unknown, token: string | null | undefined): boolean {
  if (!token) return false
  return JSON.stringify(spec ?? null).includes(token)
}
