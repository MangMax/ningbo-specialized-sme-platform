import { randomUUID } from 'node:crypto'
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { createError } from 'h3'
import { enterprise, enterpriseDirectory, enterpriseMerge } from '../../../../db/postgresql/enterprise-tables'
import { allowedActions, nextStatus, type OrderList, type FlowCommand } from '../../lib/visit-flow'
import { transfer, transferEvent, transferOrder as orders, visit } from './tables'
import { participantNames, visitAccess, type VisitAccess } from './visit-access'

const forbidden = () => createError({ statusCode: 403, message: '当前账号没有这项流转权限。' })
const conflict = () => createError({ statusCode: 409, message: '单据、走访或归属已变化，请刷新后重新核对。' })

function scope(access: VisitAccess) {
  return or(
    and(eq(orders.senderId, access.id), inArray(orders.districtCode, access.sending)),
    and(eq(orders.receiverId, access.id), inArray(orders.districtCode, access.receiving)),
  )
}

async function currentVisit(tx: NodePgDatabase, enterpriseId: number, visitId: number) {
  const [directory] = await tx.select().from(enterpriseDirectory)
    .where(eq(enterpriseDirectory.enterpriseId, enterpriseId)).for('update')
  const [merged] = await tx.select().from(enterpriseMerge).where(eq(enterpriseMerge.fromEnterpriseId, enterpriseId))
  const [record] = await tx.select().from(visit).where(eq(visit.sourceId, visitId)).for('share')
  if (!directory?.districtCode || directory.removedReason != null || merged || record?.enterpriseId !== enterpriseId
    || record.saveStatus !== 0 || !record.visitDate) throw conflict()
  return directory.districtCode
}

export async function readOrders(db: NodePgDatabase, access: VisitAccess): Promise<OrderList> {
  if (!access.sending.length && !access.receiving.length) throw forbidden()
  const rows = await db.select({ order: orders, name: enterprise.name, visitDate: visit.visitDate, saveStatus: visit.saveStatus })
    .from(orders)
    .innerJoin(enterprise, eq(enterprise.id, orders.enterpriseId))
    .innerJoin(enterpriseDirectory, and(eq(enterpriseDirectory.enterpriseId, orders.enterpriseId),
      eq(enterpriseDirectory.districtCode, orders.districtCode), isNull(enterpriseDirectory.removedReason)))
    .innerJoin(visit, and(eq(visit.sourceId, orders.visitId), eq(visit.enterpriseId, orders.enterpriseId)))
    .leftJoin(enterpriseMerge, eq(enterpriseMerge.fromEnterpriseId, orders.enterpriseId))
    .where(and(scope(access), isNull(enterpriseMerge.fromEnterpriseId)))
    .orderBy(desc(orders.id))
  const events = await db.select().from(transferEvent)
    .where(inArray(transferEvent.orderId, db.select({ id: orders.id }).from(orders).where(scope(access))))
    .orderBy(transferEvent.version)
  const grouped = new Map<string, typeof events>()
  for (const event of events) {
    const list = grouped.get(event.orderId) ?? []
    list.push(event)
    grouped.set(event.orderId, list)
  }
  const names = await participantNames([...new Set(rows.flatMap(r => [r.order.senderId, r.order.receiverId]))])
  const items: OrderList['items'] = rows.map(({ order, name, visitDate, saveStatus }) => {
    const party = order.senderId === access.id ? 'sender' : 'receiver'
    const history = grouped.get(order.id) ?? []
    const handedOver = access.handedOver.has(order.id)
    return { ...order, name, visitDate, party, history, handedOver,
      sender: names.get(order.senderId) ?? order.senderId,
      receiver: names.get(order.receiverId) ?? order.receiverId,
      actions: access.writable && !handedOver && visitDate && saveStatus === 0 ? allowedActions(order.status, party) : [] }
  })
  items.sort((a, b) => Date.parse(b.history.at(-1)!.actedAt) - Date.parse(a.history.at(-1)!.actedAt))
  return { items, writable: access.writable }
}

export async function visitOptions(db: NodePgDatabase, access: VisitAccess, id: number) {
  const [directory] = await db.select().from(enterpriseDirectory).where(eq(enterpriseDirectory.enterpriseId, id))
  const district = directory?.districtCode
  if (!district || directory.removedReason != null || !access.writable || !access.sending.includes(district)) return null
  const conflicts = await db.select({ visitId: transfer.sourceVisitId }).from(transfer)
    .where(and(eq(transfer.visitLinkStatus, 'conflict'), eq(transfer.enterpriseId, id)))
  return { receivers: await access.receivers(district), conflicts: conflicts.map(row => row.visitId) }
}

export async function writeOrder(db: NodePgDatabase, adminId: string, input: FlowCommand) {
  return db.transaction(async tx => {
    if (input.action === 'submit') {
      const district = await currentVisit(tx, input.enterpriseId, input.visitId)
      const access = await visitAccess(adminId)
      if (!access.writable || !access.sending.includes(district)) throw forbidden()
      const eligible = await access.receivers(district)
      if (!input.receivers.every(id => eligible.some(user => user.id === id))) throw forbidden()
      const [invalid] = await tx.select({ id: transfer.sourceId }).from(transfer)
        .where(and(eq(transfer.enterpriseId, input.enterpriseId), eq(transfer.sourceVisitId, String(input.visitId)),
          eq(transfer.visitLinkStatus, 'conflict'))).limit(1)
      if (invalid) throw conflict()
      const previous = await tx.select({ order: orders, note: transferEvent.note }).from(orders)
        .innerJoin(transferEvent, and(eq(transferEvent.orderId, orders.id), eq(transferEvent.version, 1)))
        .where(and(eq(orders.senderId, adminId), eq(orders.batchId, input.batchId)))
      if (previous.length) {
        if (previous.length !== input.receivers.length || previous.some(({ order, note }) =>
          order.enterpriseId !== input.enterpriseId || order.visitId !== input.visitId || order.districtCode !== district
          || !input.receivers.includes(order.receiverId) || note !== input.note
          || JSON.stringify(order.items) !== JSON.stringify(input.items))) throw conflict()
        return { ids: previous.map(p => p.order.id) }
      }
      const created = await tx.insert(orders).values(input.receivers.map(receiverId => ({
        id: randomUUID(), batchId: input.batchId, senderId: adminId, receiverId,
        enterpriseId: input.enterpriseId, visitId: input.visitId, districtCode: district, items: input.items,
        status: nextStatus.submit, version: 1,
      }))).returning({ id: orders.id })
      await tx.insert(transferEvent).values(created.map(({ id }) => ({
        orderId: id, version: 1, action: 'submit' as const, actorId: adminId, note: input.note,
      })))
      return { ids: created.map(row => row.id) }
    }
    const [order] = await tx.select().from(orders)
      .where(and(eq(orders.id, input.id), or(eq(orders.senderId, adminId), eq(orders.receiverId, adminId)))).for('update')
    if (!order) throw forbidden()
    const district = await currentVisit(tx, order.enterpriseId, order.visitId)
    const access = await visitAccess(adminId)
    const sender = adminId === order.senderId
    if (!access.writable || district !== order.districtCode || !(sender ? access.sending : access.receiving).includes(district))
      throw forbidden()
    if (access.handedOver.has(order.id))
      throw createError({ statusCode: 403, message: '已移交原系统办理。', data: { code: 'visit_transfer_handed_over' } })
    if (input.action === 'resubmit' && !(await access.receivers(district)).some(user => user.id === order.receiverId))
      throw forbidden()
    if (input.version !== order.version || !allowedActions(order.status, sender ? 'sender' : 'receiver').includes(input.action))
      throw conflict()
    const version = order.version + 1
    await tx.update(orders).set({ status: nextStatus[input.action], version }).where(eq(orders.id, order.id))
    await tx.insert(transferEvent).values({ orderId: order.id, version, action: input.action, actorId: adminId, note: input.note })
    return { ids: [order.id] }
  })
}
