import { formatStructuredAuditActor, type AdminPrincipal } from '../../../core/server/utils/auth-contract'

type AuditActor = ReturnType<typeof formatStructuredAuditActor>

// Only visit the declared command fields. Leave malformed values intact for the business validator.
function stampAt(value: unknown, path: readonly string[], actor: AuditActor): unknown {
  const [key, ...rest] = path
  if (key === '*') return Array.isArray(value) ? value.map(item => stampAt(item, rest, actor)) : value
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  if (!key) return { ...value, actor }
  if (!Object.hasOwn(value, key)) return value
  return { ...value, [key]: stampAt((value as Record<string, unknown>)[key], rest, actor) }
}

export function injectEvidenceCorrectionActors<T>(body: T, principal: AdminPrincipal | undefined): T {
  if (!principal) return body
  const actor = formatStructuredAuditActor(principal)
  return stampAt(stampAt(body, [], actor), ['operations', '*', 'publishedRow'], actor) as T
}

export function injectRosterImportPayloadActors<T>(payload: T, principal: AdminPrincipal | undefined): T {
  if (!principal) return payload
  const actor = formatStructuredAuditActor(principal)
  const paths = [
    ['officialEvidenceAppends', '*', 'evidence', 'publishedRow'],
    ['officialEvidenceCorrections'],
    ['officialEvidenceCorrections', 'operations', '*', 'publishedRow'],
    ['announcement', 'records', '*', 'events', '*', 'evidence', '*', 'publishedRow'],
  ]
  return paths.reduce<unknown>((result, path) => stampAt(result, path, actor), payload) as T
}
