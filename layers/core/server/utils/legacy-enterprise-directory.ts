import { createHash } from 'node:crypto'
import { asc, isNotNull } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { enterprise, enterpriseIndustry, enterpriseMerge, enterpriseRegion } from '../../../../db/postgresql/enterprise-tables'
import { legacyEnterpriseUscc } from '../../lib/enterprise-uscc'
import { EnterpriseKernelError, enterpriseDetailsSchema, enterpriseFieldsSchema } from './enterprise-contract'
import { readPostgresEnterpriseDetailsBatch } from './enterprise-directory-postgres'
import { applyLegacyEnterpriseDetails, lockReviewedEnterpriseBatch } from './enterprise-directory-postgres-write'
import { canonicalEnterpriseId } from './enterprise-identity-postgres'
import type { LegacyEnterpriseRow } from './jobs/legacy-enterprise-source'

type Transaction = Parameters<Parameters<NodePgDatabase['transaction']>[0]>[0]

export async function legacyEnterpriseOwners(db: NodePgDatabase) {
  const identities = await db.select({ id: enterprise.id, uscc: enterprise.usccNorm }).from(enterprise)
    .where(isNotNull(enterprise.usccNorm)).orderBy(asc(enterprise.id))
  const merged = new Set((await db.select({ id: enterpriseMerge.fromEnterpriseId }).from(enterpriseMerge)).map(row => row.id))
  const owners = new Map<string, Set<number>>()
  for (const { id, uscc } of identities) {
    const identity = legacyEnterpriseUscc(uscc)
    if (identity.verdict !== 'ok') continue
    const canonical = merged.has(id) ? await canonicalEnterpriseId(db, id) : id
    if (canonical === null) continue
    const candidates = owners.get(identity.code) ?? new Set<number>()
    candidates.add(canonical)
    owners.set(identity.code, candidates)
  }

  return owners
}

export async function planLegacyEnterpriseDirectory<T extends { credit_code: string | null }>(db: NodePgDatabase, rows: T[]) {
  const owners = await legacyEnterpriseOwners(db)
  const source = Map.groupBy(rows, row => {
    const identity = legacyEnterpriseUscc(row.credit_code)
    return identity.verdict === 'ok' ? identity.code : null
  })
  const matches = new Map<number, T[]>()
  let pending = 0
  for (const [code, group] of source) {
    const candidates = code === null ? undefined : owners.get(code)
    if (group.length !== 1 || candidates?.size !== 1) {
      pending += group.length
      continue
    }
    const id = [...candidates][0]!
    const matched = matches.get(id) ?? []
    matched.push(group[0]!)
    matches.set(id, matched)
  }
  return { matches, pending }
}

type Region = typeof enterpriseRegion.$inferSelect
function uniqueCode(regions: Region[], value: string) {
  const matches = regions.filter(region => region.code === value || region.name === value)
  return matches.length === 1 ? matches[0]!.code : undefined
}

function consensus<T>(values: readonly (T | undefined)[]) {
  const first = values[0]
  return first !== undefined && values.every(value => value === first) ? first : undefined
}

async function readDictionaries(tx: Transaction) {
  const regions = await tx.select().from(enterpriseRegion)
  return {
    districts: regions.filter(region => region.level === 2),
    townships: Map.groupBy(regions.filter(region => region.level === 3), region => region.parentCode),
    industries: new Set((await tx.select().from(enterpriseIndustry)).filter(row => row.level === 3).map(row => row.code)),
  }
}

type Details = Awaited<ReturnType<typeof readPostgresEnterpriseDetailsBatch>>[number]
type Dictionaries = Awaited<ReturnType<typeof readDictionaries>>

function readOwnedFields(rows: LegacyEnterpriseRow[], before: Details, { districts, townships, industries }: Dictionaries) {
  const names = rows.map(({ enterprise_name }) => enterpriseFieldsSchema.shape.name.safeParse(enterprise_name))
  const addresses = rows.map(({ registered_place }) => enterpriseDetailsSchema.shape.registeredAddress.safeParse(registered_place))
  const districtCodes = rows.map(({ county }) => county === null ? null : uniqueCode(districts, county.trim()))
  const industryCodes = rows.map(({ industry_code: raw }) => {
    if (raw === null) return null
    const code = raw.trim()
    return /^\d{4}$/.test(code) && industries.has(code) ? code : undefined
  })

  const name = consensus(names.map(parsed => parsed.data))
  const registeredAddress = consensus(addresses.map(parsed => parsed.data))
  let districtCode = consensus(districtCodes)
  const industryCode = consensus(industryCodes)
  const townshipCodes = rows.map(({ region }, index) => {
    if (region === null) return null
    const district = districtCodes[index]
    return district == null ? undefined : uniqueCode(townships.get(district) ?? [], region.trim())
  })
  let townshipCode = consensus(townshipCodes)
  let issue = [name, registeredAddress, districtCode, industryCode, townshipCode].includes(undefined)

  // When a district or township is rejected, the surviving pair still has to belong together.
  const targetDistrict = districtCode === undefined ? before.districtCode : districtCode
  const targetTownship = townshipCode === undefined ? before.townshipCode : townshipCode
  if (targetTownship !== null && !townships.get(targetDistrict)?.some(region => region.code === targetTownship)) {
    if (districtCode !== undefined && townshipCode === undefined) districtCode = undefined
    else townshipCode = undefined
    issue = true
  }
  return { issue, fields: { name, registeredAddress, districtCode, townshipCode, industryCode } }
}

export async function updateLegacyEnterpriseDirectoryBatch(
  tx: Transaction,
  rows: LegacyEnterpriseRow[],
  batch: [number, LegacyEnterpriseRow[]][],
  options: { jobId: string; actor: { type: 'user' | 'agent'; id: string } },
) {
  const ids = batch.map(([id]) => id)
  await lockReviewedEnterpriseBatch(tx, ids, [])
  // A concurrent identity edit may invalidate the grouping. Abort this batch so a fresh pull can regroup.
  const current = (await planLegacyEnterpriseDirectory(tx, rows)).matches
  if (batch.some(([id, expected]) => {
    const actual = current.get(id)
    return actual?.length !== expected.length || expected.some((row, index) => actual[index] !== row)
  })) throw new Error('Legacy enterprise identity changed during pull')

  const details = await readPostgresEnterpriseDetailsBatch(tx, ids)
  const dictionaries = await readDictionaries(tx)
  const entries = details.filter(row => row.removedReason === null).map(before => ({
    before, ...readOwnedFields(current.get(before.id)!, before, dictionaries),
  }))
  const renames = entries.filter(({ before, fields }) => fields.name !== undefined && fields.name !== before.name)
  await lockReviewedEnterpriseBatch(tx, renames.map(({ before }) => before.id), renames.map(({ fields }) => ({ name: fields.name })))

  let updated = 0
  let fieldIssues = 0
  for (const { before, fields, issue } of entries) {
    let hasIssue = issue
    const key = `legacy-enterprise-pull:${options.jobId}:${before.id}:${before.revision}`
    const audit = {
      idempotencyKey: key, requestHash: createHash('sha256').update(JSON.stringify(fields)).digest('hex'),
      actor: options.actor,
      basis: '旧源只读同步：enterprise_zjtx_summary',
    }
    try {
      if (await applyLegacyEnterpriseDetails(tx, before, fields, audit)) updated++
    } catch (error) {
      if (!(error instanceof EnterpriseKernelError) || !['identity_conflict', 'alias_lifecycle_required'].includes(error.code)) throw error
      // The name guard rejects before it writes anything. Other source fields can still advance.
      hasIssue = true
      if (await applyLegacyEnterpriseDetails(tx, before, { ...fields, name: undefined }, audit)) updated++
    }
    if (hasIssue) fieldIssues++
  }
  return { updated, fieldIssues }
}
