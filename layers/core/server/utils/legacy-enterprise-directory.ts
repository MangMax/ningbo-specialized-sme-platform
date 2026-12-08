import { createHash } from 'node:crypto'
import { asc, isNotNull } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { enterprise, enterpriseIndustry, enterpriseMerge, enterpriseRegion } from '../../../../db/postgresql/enterprise-tables'
import { legacyEnterpriseUscc } from '../../lib/enterprise-uscc'
import { EnterpriseKernelError, enterpriseDetailsSchema, enterpriseFieldsSchema, type EnterpriseFields } from './enterprise-contract'
import { readPostgresEnterpriseDetailsBatch } from './enterprise-directory-postgres'
import { applyLegacyEnterpriseDetails, lockReviewedEnterpriseBatch } from './enterprise-directory-postgres-write'
import { canonicalEnterpriseId } from './enterprise-identity-postgres'
import type { LegacyEnterpriseRow } from './jobs/legacy-enterprise-source'

type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

async function matchSource(tx: Transaction, rows: LegacyEnterpriseRow[]) {
  const identities = await tx.select({ id: enterprise.id, uscc: enterprise.usccNorm }).from(enterprise)
    .where(isNotNull(enterprise.usccNorm)).orderBy(asc(enterprise.id))
  const merged = new Set((await tx.select({ id: enterpriseMerge.fromEnterpriseId }).from(enterpriseMerge)).map(row => row.id))
  const owners = new Map<string, Set<number>>()
  for (const { id, uscc } of identities) {
    const identity = legacyEnterpriseUscc(uscc)
    if (identity.verdict !== 'ok') continue
    const canonical = merged.has(id) ? await canonicalEnterpriseId(tx, id) : id
    if (canonical === null) continue
    const candidates = owners.get(identity.code) ?? new Set<number>()
    candidates.add(canonical)
    owners.set(identity.code, candidates)
  }

  const source = Map.groupBy(rows, row => {
    const identity = legacyEnterpriseUscc(row.credit_code)
    return identity.verdict === 'ok' ? identity.code : null
  })
  const matches = new Map<number, LegacyEnterpriseRow[]>()
  for (const [code, group] of source) {
    if (code === null || group.length !== 1) continue
    const candidates = owners.get(code)
    if (candidates?.size !== 1) continue
    const [owner] = candidates
    const matchesForOwner = matches.get(owner!) ?? []
    matchesForOwner.push(group[0]!)
    matches.set(owner!, matchesForOwner)
  }
  // A canonical enterprise can be reachable by more than one historical credit code.
  return [...matches].flatMap(([id, group]) => group.length === 1 ? [{ id, row: group[0]! }] : [])
}

function readText(raw: string | null) {
  return raw?.trim() || undefined
}

type Region = Pick<typeof enterpriseRegion.$inferSelect, 'code' | 'name' | 'parentCode' | 'level'>
function uniqueCode(regions: Region[], value: string) {
  const matches = regions.filter(region => region.code === value || region.name === value)
  return matches.length === 1 ? matches[0]!.code : undefined
}

export async function updateLegacyEnterpriseDirectory(
  tx: Transaction,
  rows: LegacyEnterpriseRow[],
  options: { jobId: string; adminId: string; checkCancelled(): Promise<void> },
) {
  const candidates = new Map((await matchSource(tx, rows)).map(({ id, row }) => [id, row]))
  await lockReviewedEnterpriseBatch(tx, [...candidates.keys()], [])
  // Recheck after taking the directory's writer locks. A concurrent merge may
  // have redirected an enterprise while this task was waiting for its lock.
  const matches = (await matchSource(tx, rows)).filter(({ id, row }) => candidates.get(id) === row)
  const regions = await tx.select().from(enterpriseRegion)
  const districts = regions.filter(region => region.level === 2)
  const townships = Map.groupBy(regions.filter(region => region.level === 3), region => region.parentCode)
  const industries = new Set((await tx.select().from(enterpriseIndustry)).filter(row => row.level === 3).map(row => row.code))
  const names = new Map(matches.map(({ id, row }) => [
    id, enterpriseFieldsSchema.shape.name.safeParse(readText(row.enterprise_name)),
  ]))
  const details = await readPostgresEnterpriseDetailsBatch(tx, matches.map(match => match.id))
  const current = new Map(details.filter(row => row.mergedInto === null && row.removedReason === null)
    .map(row => [row.id, row]))
  const renames = [...current].flatMap(([id, before]) => {
    const name = names.get(id)!
    return name.success && name.data && name.data !== before.name ? [{ id, name: name.data }] : []
  })
  await lockReviewedEnterpriseBatch(tx, renames.map(row => row.id), renames.map(row => ({ name: row.name })))

  let updated = 0
  let pending = rows.length - matches.length
  let fieldIssues = 0
  for (const [index, { id, row }] of matches.entries()) {
    if (index % 100 === 0) await options.checkCancelled()
    const before = current.get(id)
    if (!before) {
      pending++
      continue
    }
    const name = names.get(id)!
    const address = enterpriseDetailsSchema.shape.registeredAddress.optional().safeParse(readText(row.registered_place))
    const district = readText(row.county)
    const township = readText(row.region)
    const industry = readText(row.industry_code)
    const districtCode = district ? uniqueCode(districts, district) : undefined
    const townshipCode = township && (!district || districtCode)
      ? uniqueCode(townships.get(districtCode ?? before.districtCode) ?? [], township)
      : undefined
    const codes: Pick<EnterpriseFields, 'districtCode' | 'townshipCode' | 'industryCode'> = {}
    // Keep an existing township if the incoming row cannot establish its replacement in the new district.
    const districtConflict = districtCode && districtCode !== before.districtCode && before.townshipCode && !townshipCode
    if (districtCode && !districtConflict) codes.districtCode = districtCode
    if (townshipCode) codes.townshipCode = townshipCode
    if (industry && /^\d{4}$/.test(industry) && industries.has(industry)) codes.industryCode = industry

    let issue = !name.success || !address.success || Boolean(districtConflict
      || (district && !districtCode) || (township && !townshipCode) || (industry && !codes.industryCode))
    const key = `legacy-enterprise-pull:${options.jobId}:${id}`
    const audit = { idempotencyKey: key, requestHash: createHash('sha256').update(JSON.stringify(name.data ?? null)).digest('hex'),
      actor: { type: 'user' as const, id: `admin:${options.adminId}` },
      basis: '旧源只读同步：enterprise_zjtx_summary' }
    const fields = { ...codes, registeredAddress: address.success ? address.data ?? undefined : undefined }
    try {
      if (await applyLegacyEnterpriseDetails(tx, before, { ...fields, name: name.success ? name.data : undefined }, audit)) updated++
    } catch (error) {
      if (!(error instanceof EnterpriseKernelError) || !['identity_conflict', 'alias_lifecycle_required'].includes(error.code)) throw error
      // The name guard rejects before it writes anything. Other source fields can still advance.
      issue = true
      if (await applyLegacyEnterpriseDetails(tx, before, fields, audit)) updated++
    }
    if (issue) fieldIssues++
  }
  return { updated, pending, fieldIssues }
}
