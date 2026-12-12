import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { annualObservations } from './source-observations'
import { metrics, ratioFormula } from '../../lib/metrics'
import { percentage } from './indicator-calculation'
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { createError } from 'h3'
import type { z } from 'zod'
import { usePostgresDirectoryDb } from '../../../../db/postgresql/client'
import { enterprise } from '../../../../db/postgresql/enterprise-tables'
import { indicatorAdoption as ad, indicatorValue as val } from '../../../../db/postgresql/indicator-tables'
import type { IndicatorScope } from '../../lib/contracts'
import type { adoptionInput, materialInput, valueInput } from './indicator-input'

function inScope(table: typeof ad | typeof val, scope: IndicatorScope) {
  return and(eq(table.enterpriseId, scope.enterpriseId), eq(table.metric, scope.metric), eq(table.year, scope.year), eq(table.basis, scope.basis))
}

export async function recordValue(input: z.infer<typeof valueInput>) {
  const db = usePostgresDirectoryDb()
  const [owner] = await db.select({ id: enterprise.id }).from(enterprise).where(eq(enterprise.id, input.enterpriseId))
  if (!owner) throw createError({ statusCode: 404, message: '未找到企业。' })
  const [value] = await db.insert(val).values(input).returning()
  return value!
}

export function adoptValue(input: z.infer<typeof adoptionInput>) {
  return usePostgresDirectoryDb().transaction(async tx => {
    const [scope] = await tx.select({ enterpriseId: val.enterpriseId, metric: val.metric, year: val.year, basis: val.basis })
      .from(val).where(and(eq(val.id, input.valueId), isNull(val.sourceRowId)))
    const metric = metrics.find(key => key === scope?.metric)
    if (!scope || !metric) throw createError({ statusCode: 404, message: '未找到材料版本。' })
    const lockKey = JSON.stringify([scope.enterpriseId, scope.metric, scope.year, scope.basis])
    // Drizzle exposes row locks, but the first decision has no row to lock.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(21786, hashtext(${lockKey}))`)
    const [current] = await tx.select({ id: ad.id }).from(ad).where(and(inScope(ad, { ...scope, metric }), eq(ad.isCurrent, true)))
    if ((current?.id ?? null) !== input.predecessorId) throw createError({ statusCode: 409, message: '当前采用值已更新，请核对最新材料后重新决定。' })
    if (current) await tx.update(ad).set({ isCurrent: false }).where(eq(ad.id, current.id))
    const [decision] = await tx.insert(ad).values({ ...scope, metric, valueId: input.valueId, actor: input.actor, reason: input.reason }).returning()
    return decision!
  })
}

export function provenance(scope: IndicatorScope) {
  return usePostgresDirectoryDb().transaction(async tx => {
    const values = await tx.select().from(val).where(and(inScope(val, scope), isNull(val.sourceRowId))).orderBy(desc(val.id))
    const ids = values.flatMap(v => [v.numeratorId, v.denominatorId]).filter((id): id is number => id !== null)
    const history = await tx.select().from(ad).where(inScope(ad, scope)).orderBy(desc(ad.id))
    const observations = await annualObservations(tx, scope.enterpriseId, scope.year)
    return { values, history, ...(observations.length && { observations }), ...(ids.length ? { operands: await tx.select().from(val).where(inArray(val.id, ids)) } : {}) }
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}

export function recordMaterial(input: z.infer<typeof materialInput>) {
  return usePostgresDirectoryDb().transaction(tx => recordMaterialIn(tx, input), { isolationLevel: 'repeatable read' })
}

export async function recordMaterialIn(tx: NodePgDatabase, input: z.infer<typeof materialInput>) {
  const { values, ...material } = input
  const [owner] = await tx.select({ id: enterprise.id }).from(enterprise).where(eq(enterprise.id, input.enterpriseId))
  if (!owner) throw createError({ statusCode: 404, message: '未找到企业。' })
  const candidates: (typeof val.$inferInsert)[] = []
  for (const row of values) {
    if (!('calculate' in row)) {
      candidates.push({ ...material, ...row })
      continue
    }
    const operands = await tx.select({ value: val }).from(ad).innerJoin(val, eq(val.id, ad.valueId))
      .where(and(eq(ad.enterpriseId, input.enterpriseId), eq(ad.year, input.year), eq(ad.basis, input.basis),
        eq(ad.isCurrent, true), inArray(ad.metric, ['rdExpense', 'revenue'])))
    const find = (metric: IndicatorScope['metric']) => operands.find(v => v.value.metric === metric)?.value
    const n = find('rdExpense')
    const d = find('revenue')
    candidates.push({ ...material, metric: 'rdRatio', formula: ratioFormula, locator: '按已采用值计算', unit: '%',
      numeratorId: n?.id, denominatorId: d?.id, ...percentage(n, d) })
  }
  return { values: await tx.insert(val).values(candidates).returning() }
}
