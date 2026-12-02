import { createError, getHeader, setHeader, type H3Event } from 'h3'
import { readApiToken, resolveApiAuth, unauthorizedApiMessage } from './api-auth'

/** 在 HTTP 写入口执行 API token 校验。 */
export function requireApiToken(event: H3Event): void {
  const state = resolveApiAuth({
    given: readApiToken({
      authorization: headerOrUndefined(event, 'authorization'),
      'x-api-token': headerOrUndefined(event, 'x-api-token'),
    }),
    configured: useRuntimeConfig().apiToken,
  })
  if (state.writeAuthorized) return

  // 抛错而不是返回布尔:调用方(路由)在守卫失败后**没有任何合理的后续动作**,
  // 「返回布尔让路由记得判」只会多一处忘判的机会。
  //
  // `www-authenticate` 得**先写进响应**再抛:h3 的 `createError` 只接受状态码/文案/data,
  // 不接受响应头,而抛出去的错会走 error 处理链,那时再补头就晚了。
  setHeader(event, 'www-authenticate', 'Bearer realm="agent-api"')
  throw createError({
    statusCode: 401,
    message: unauthorizedApiMessage(state.reason),
    data: { reason: state.reason },
  })
}

/** h3 的 `getHeader` 会返回 string | undefined;数组形态(重复头)这里当没带。 */
function headerOrUndefined(event: H3Event, name: string): string | undefined {
  const value = getHeader(event, name)
  return typeof value === 'string' ? value : undefined
}
