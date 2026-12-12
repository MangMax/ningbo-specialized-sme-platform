import { legacyEnterpriseUscc } from '../../core/server/public'
import type { CultivationSource } from './source'

export function matchCultivation(source: CultivationSource, owners: Map<string, Set<number>>) {
  function resolve<T extends { creditCode: string | null }>({ creditCode, ...row }: T) {
    const identity = legacyEnterpriseUscc(creditCode)
    const matches = identity.verdict === 'ok' ? owners.get(identity.code) : undefined
    return matches?.size === 1 ? [{ ...row, enterpriseId: [...matches][0]! }] : []
  }
  const memberships = source.memberships.flatMap(resolve)
  const applications = source.applications.flatMap(resolve)
  const matched = new Set(applications.map(row => row.sourceId))
  const codes = new Map(source.applications.map(row => [row.sourceId, legacyEnterpriseUscc(row.creditCode).code]))
  const sessions = source.sessions.flatMap(({ creditCode, applicationId, ...row }) => {
    if (applicationId == null || !matched.has(applicationId)) return []
    // The application owns the round. An explicit conflicting detail code vetoes the link.
    const detail = legacyEnterpriseUscc(creditCode)
    if (detail.code && detail.code !== codes.get(applicationId)) return []
    return [{ ...row, applicationId }]
  })

  return { memberships, applications, sessions }
}
