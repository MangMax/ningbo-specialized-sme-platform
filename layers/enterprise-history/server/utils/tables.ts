import { bigint, date, integer, text, timestamp, uuid, primaryKey, unique } from 'drizzle-orm/pg-core'
import { businessSchema } from '../../../../db/postgresql/business-schema'
import { enterprise, enterpriseRegion } from '../../../../db/postgresql/enterprise-tables'

export const visit = businessSchema.table('enterprise_visit', {
  sourceId: integer('source_id').primaryKey(),
  enterpriseId: bigint('enterprise_id', { mode: 'number' }).references(() => enterprise.id),
  declareYear: integer('declare_year'),
  visitDate: date('visit_date'),
  visitType: integer('visit_type'),
  saveStatus: integer('save_status'),
  enterpriseAppealRecord: text('enterprise_appeal_record'),
  appealResolutionSuggestion: text('appeal_resolution_suggestion'),
})

export const transfer = businessSchema.table('enterprise_transfer', {
  sourceId: text('source_id').primaryKey(),
  enterpriseId: bigint('enterprise_id', { mode: 'number' }).references(() => enterprise.id),
  transferNo: text('transfer_no').notNull(),
  sourceVisitId: text('source_visit_id'),
  visitLinkStatus: text('visit_link_status').notNull(),
  reviewStatus: text('review_status').notNull(),
  transferNote: text('transfer_note'),
  reviewComment: text('review_comment'),
  submittedAt: timestamp('submitted_at', { mode: 'string' }),
  reviewedAt: timestamp('reviewed_at', { mode: 'string' }),
})

const sourceKey = () => text('source_id').primaryKey()
const owner = () => bigint('enterprise_id', { mode: 'number' }).references(() => enterprise.id)
const sourceTime = (name: string) => timestamp(name, { mode: 'string' })

export const demand = businessSchema.table('enterprise_demand', {
  sourceId: sourceKey(), enterpriseId: owner(),
  typeIds: text('type_ids').array().notNull(),
  typeNames: text('type_names').array().notNull(),
  remark: text('remark'),
  handlingStatus: text('handling_status'),
  createdAt: sourceTime('created_at'),
  updatedAt: sourceTime('updated_at'),
})

export const trainingTask = businessSchema.table('training_task', {
  sourceId: sourceKey(), name: text('name'), scheduledAt: sourceTime('scheduled_at'), place: text('place'),
})

export const trainingAssignment = businessSchema.table('training_assignment', {
  sourceId: sourceKey(), enterpriseId: owner(),
  taskId: text('task_id'), trainingTime: sourceTime('training_time'), completionState: integer('completion_state'),
})

export const serviceTask = businessSchema.table('service_team_task', {
  sourceId: sourceKey(), enterpriseId: owner(),
  organization: text('organization'), content: text('content'), submittedAt: sourceTime('submitted_at'), status: integer('status'),
})

export const serviceRound = businessSchema.table('service_team_round', {
  sourceId: sourceKey(), enterpriseId: owner(), taskId: text('task_id'), contactedAt: sourceTime('contacted_at'),
  feedback: text('feedback'), status: integer('status'), opinion: text('opinion'),
})

export const transferOrder = businessSchema.table('visit_transfer_order', {
  id: uuid('id').primaryKey(), batchId: uuid('batch_id').notNull(),
  enterpriseId: owner().notNull(), visitId: integer('visit_id').notNull().references(() => visit.sourceId),
  districtCode: text('district_code').notNull().references(() => enterpriseRegion.code),
  senderId: text('sender_id').notNull(), receiverId: text('receiver_id').notNull(),
  items: text('items').array().notNull(),
  status: text('status', { enum: ['pending', 'returned', 'approved', 'cancelled'] }).notNull(),
  version: integer('version').notNull(),
}, table => [unique().on(table.senderId, table.batchId, table.receiverId)])

export const transferEvent = businessSchema.table('visit_transfer_event', {
  orderId: uuid('order_id').notNull().references(() => transferOrder.id),
  version: integer('version').notNull(),
  action: text('action', { enum: ['submit', 'approve', 'return', 'cancel', 'resubmit'] }).notNull(),
  actorId: text('actor_id').notNull(),
  actedAt: timestamp('acted_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  note: text('note').notNull(),
}, table => [primaryKey({ columns: [table.orderId, table.version] })])
