import { normalizeEnterpriseName, normalizeReviewedUscc } from '../../core/public'

type Identity = { name: string; uscc?: string | null }

export function leadIdentityCounts(rows: Identity[]) {
  const counts = new Map<string, number>()
  for (const row of rows) {
    const name = normalizeEnterpriseName(row.name)
    const code = normalizeReviewedUscc(row.uscc ?? '')
    const keys = [code ? 'code:' + code : 'uncoded:' + name, 'name:' + name]
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return counts
}

export function matchingLeadRows(counts: ReadonlyMap<string, number>, row: Identity) {
  const code = normalizeReviewedUscc(row.uscc ?? '')
  const name = normalizeEnterpriseName(row.name)
  if (!code) return counts.get('name:' + name) ?? 0
  return (counts.get('code:' + code) ?? 0) + (counts.get('uncoded:' + name) ?? 0)
}
