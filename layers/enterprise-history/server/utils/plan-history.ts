import { legacyEnterpriseUscc } from '../../../core/lib/enterprise-uscc'

interface Source {
  sourceId: string
  creditCode: string | null
}

export function planHistory<V extends Source, T extends Source & { sourceVisitId: string | null }>(
  owners: Map<string, Set<number>>, visits: V[], transfers: T[],
) {
  function resolve({ creditCode }: Source) {
    const { code, verdict } = legacyEnterpriseUscc(creditCode)
    const candidates = verdict === 'ok' ? owners.get(code) : undefined
    return candidates?.size === 1 ? candidates.values().next().value : undefined
  }

  const visitById = new Map(visits.map(row => [row.sourceId, row]))
  const resolvedVisits = visits.flatMap(row => {
    const enterpriseId = resolve(row)
    return enterpriseId === undefined ? [] : [{ enterpriseId, row }]
  })
  const resolvedTransfers = transfers.flatMap(row => {
    const enterpriseId = resolve(row)
    if (enterpriseId === undefined) return []
    const visit = row.sourceVisitId === null ? undefined : visitById.get(row.sourceVisitId)
    const visitLinkStatus = !visit ? 'missing'
      : resolve(visit) === enterpriseId && legacyEnterpriseUscc(visit.creditCode).code === legacyEnterpriseUscc(row.creditCode).code
        ? 'linked' : 'conflict'
    return [{ enterpriseId, row, visitLinkStatus }]
  })
  return {
    visits: resolvedVisits, transfers: resolvedTransfers,
    counts: {
      visits: resolvedVisits.length,
      transfers: resolvedTransfers.length,
      pending: visits.length + transfers.length - resolvedVisits.length - resolvedTransfers.length,
      missing: resolvedTransfers.filter(row => row.visitLinkStatus === 'missing').length,
      conflicts: resolvedTransfers.filter(row => row.visitLinkStatus === 'conflict').length,
    },
  }
}
