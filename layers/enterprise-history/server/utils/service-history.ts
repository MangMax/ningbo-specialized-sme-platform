import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { legacyEnterpriseOwners, legacyEnterpriseUscc, sourceRowChange } from '../../../core/server/public'
import { demand, serviceRound, serviceTask, trainingAssignment, trainingTask } from './tables'

type Owned<T> = Omit<T, 'enterpriseId'> & { creditCode: string | null }
export type Demand = Owned<typeof demand.$inferSelect>
export type Training = Owned<typeof trainingAssignment.$inferSelect>
export type Service = Owned<typeof serviceTask.$inferSelect>
export type Round = Owned<typeof serviceRound.$inferSelect>
export type ServiceSource =
  | { kind: 'demand'; requests: Demand[] }
  | { kind: 'training'; tasks: (typeof trainingTask.$inferSelect)[]; assignments: Training[] }
  | { kind: 'service'; tasks: Service[]; rounds: Round[] }

export async function syncServices(tx: NodePgDatabase, data: ServiceSource, cancelled: () => Promise<boolean>) {
  const owners = await legacyEnterpriseOwners(tx)
  let pending = 0
  function assign<T extends { creditCode: string | null }>({ creditCode, ...row }: T) {
    const normalized = legacyEnterpriseUscc(creditCode)
    const matches = normalized.verdict === 'ok' ? owners.get(normalized.code) : undefined
    const enterpriseId = matches?.size === 1 ? [...matches][0]! : null
    if (!enterpriseId) pending++
    return { ...row, enterpriseId }
  }
  async function batches<T>(rows: T[], write: (batch: T[]) => Promise<unknown>) {
    for (let start = 0; start < rows.length; start += 500) {
      if (await cancelled()) throw new Error('已取消')
      await write(rows.slice(start, start + 500))
    }
  }
  if (data.kind === 'demand') {
    await batches(data.requests.map(assign), rows => tx.insert(demand).values(rows).onConflictDoUpdate(sourceRowChange(demand)))
    return { pending, count: data.requests.length }
  }
  if (data.kind === 'training') {
    const known = new Set(data.tasks.map(row => row.sourceId))
    await batches(data.tasks, rows => tx.insert(trainingTask).values(rows).onConflictDoUpdate(sourceRowChange(trainingTask)))
    const records = data.assignments.map(row => {
      const record = assign(row)
      if (!row.taskId || !known.has(row.taskId)) {
        if (record.enterpriseId) pending++
        record.enterpriseId = null
      }
      return record
    })
    await batches(records, rows => tx.insert(trainingAssignment).values(rows).onConflictDoUpdate(sourceRowChange(trainingAssignment)))
    return { pending, count: records.length + data.tasks.length }
  }

  const tasks = data.tasks.map(assign)
  const codes = new Map(data.tasks.map(task => [task.sourceId, legacyEnterpriseUscc(task.creditCode).code]))
  const byId = new Map(tasks.map(task => [task.sourceId, task.enterpriseId]))
  const rounds = data.rounds.map(row => {
    const result = assign(row)
    if (result.enterpriseId && (!row.taskId || result.enterpriseId !== byId.get(row.taskId)
      || codes.get(row.taskId) !== legacyEnterpriseUscc(row.creditCode).code)) {
      result.enterpriseId = null
      pending++
    }
    return result
  })
  // A task can move even when an old round is absent from this snapshot.
  const stored = await tx.select({ id: serviceRound.sourceId, task: serviceRound.taskId, owner: serviceRound.enterpriseId })
    .from(serviceRound).where(isNotNull(serviceRound.enterpriseId))
  const stale = stored.filter(row => row.task && byId.has(row.task) && byId.get(row.task) !== row.owner)
  await batches(stale.map(row => row.id), ids => tx.update(serviceRound).set({ enterpriseId: null }).where(inArray(serviceRound.sourceId, ids)))
  await batches(tasks, rows => tx.insert(serviceTask).values(rows).onConflictDoUpdate(sourceRowChange(serviceTask)))
  await batches(rounds, rows => tx.insert(serviceRound).values(rows).onConflictDoUpdate(sourceRowChange(serviceRound)))
  return { pending, count: tasks.length + rounds.length }
}

export async function readServices(db: NodePgDatabase, id: number) {
  const demands = await db.select().from(demand).where(eq(demand.enterpriseId, id))
    .orderBy(desc(demand.createdAt), desc(demand.sourceId))
  const training = await db.select({ task: trainingTask, assignment: trainingAssignment }).from(trainingAssignment)
    .innerJoin(trainingTask, eq(trainingAssignment.taskId, trainingTask.sourceId))
    .where(eq(trainingAssignment.enterpriseId, id)).orderBy(desc(trainingTask.scheduledAt), desc(trainingAssignment.sourceId))
  const tasks = await db.select().from(serviceTask).where(eq(serviceTask.enterpriseId, id))
    .orderBy(desc(serviceTask.submittedAt), desc(serviceTask.sourceId))
  const rounds = await db.select({ round: serviceRound }).from(serviceRound)
    .innerJoin(serviceTask, and(eq(serviceRound.taskId, serviceTask.sourceId), eq(serviceRound.enterpriseId, serviceTask.enterpriseId)))
    .where(eq(serviceRound.enterpriseId, id)).orderBy(desc(serviceRound.contactedAt), desc(serviceRound.sourceId))
  const grouped = new Map<string, (typeof serviceRound.$inferSelect)[]>()
  for (const { round } of rounds) {
    const items = grouped.get(round.taskId!) ?? []
    items.push(round)
    grouped.set(round.taskId!, items)
  }
  return { demands, training, services: tasks.map(task => ({ ...task, rounds: grouped.get(task.sourceId) ?? [] })) }
}
