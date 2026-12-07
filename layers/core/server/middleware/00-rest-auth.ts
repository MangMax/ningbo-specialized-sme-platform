import { defineMiddleware } from 'nitro/h3'
import { requireRestAdminPrincipal } from '../utils/auth-principal'
import { matchRestRouteAuthPolicy } from '../utils/rest-auth-policy'

export default defineMiddleware(async (event) => {
  const url = new URL(event.req.url)
  const policy = matchRestRouteAuthPolicy(event.req.method, url.pathname)
  if (policy.kind !== 'protected') return

  const result = await requireRestAdminPrincipal(event, {
    ...policy.requirement,
    csrf: policy.csrf,
  })
  if (!result.ok) {
    return result.response
  }
})
