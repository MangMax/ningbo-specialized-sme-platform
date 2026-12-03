import { and, count, desc, eq, sql } from 'drizzle-orm'
import { createError } from 'h3'
import type { z } from 'zod'
import { usePostgresDirectoryDb } from '../../../../db/postgresql/client'
import { enterprise } from '../../../../db/postgresql/enterprise-tables'
import { indicatorAdoption as ad, indicatorValue as val } from '../../../../db/postgresql/indicator-tables'
import type { IndicatorScope } from '../../lib/contracts'
import type { adoptionInput, valueInput } from './indicator-input'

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
      .from(val).where(eq(val.id, input.valueId))
    if (!scope) throw createError({ statusCode: 404, message: '未找到材料版本。' })
    const lockKey = JSON.stringify([scope.enterpriseId, scope.metric, scope.year, scope.basis])
    // Drizzle exposes row locks, but the first decision has no row to lock.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(21786, hashtext(${lockKey}))`)
    const [current] = await tx.select({ id: ad.id }).from(ad).where(and(inScope(ad, scope), eq(ad.isCurrent, true)))
    if ((current?.id ?? null) !== input.predecessorId) throw createError({ statusCode: 409, message: '当前采用值已更新，请核对最新材料后重新决定。' })
    if (current) await tx.update(ad).set({ isCurrent: false }).where(eq(ad.id, current.id))
    const [decision] = await tx.insert(ad).values({ ...scope, valueId: input.valueId, actor: input.actor, reason: input.reason }).returning()
    return decision!
  })
}

export function provenance(scope: IndicatorScope) {
  return usePostgresDirectoryDb().transaction(async tx => ({
    values: await tx.select().from(val).where(inScope(val, scope)).orderBy(desc(val.id)),
    history: await tx.select().from(ad).where(inScope(ad, scope)).orderBy(desc(ad.id)),
  }), { isolationLevel: 'repeatable read', accessMode: 'read only' })
}

export function adoptedValues(page: number, limit: number, scope: Partial<IndicatorScope>) {
  const filter = and(eq(ad.isCurrent, true),
    scope.enterpriseId === undefined ? undefined : eq(ad.enterpriseId, scope.enterpriseId),
    scope.metric === undefined ? undefined : eq(ad.metric, scope.metric),
    scope.year === undefined ? undefined : eq(ad.year, scope.year),
    scope.basis === undefined ? undefined : eq(ad.basis, scope.basis))
  return usePostgresDirectoryDb().transaction(async tx => {
    const [summary] = await tx.select({ total: count() }).from(ad).where(filter)
    const rows = await tx.select({ enterpriseId: ad.enterpriseId, name: enterprise.name, metric: ad.metric, year: ad.year,
      basis: ad.basis, valueId: ad.valueId, amount: val.amount, lower: val.lower, upper: val.upper, unit: val.unit })
      .from(ad).innerJoin(val, eq(val.id, ad.valueId)).innerJoin(enterprise, eq(enterprise.id, ad.enterpriseId))
      .where(filter).orderBy(ad.enterpriseId, ad.metric, ad.year, ad.basis).limit(limit).offset((page - 1) * limit)
    return { rows, total: summary!.total }
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}
