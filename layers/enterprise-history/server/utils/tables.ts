import { bigint, date, integer, text, timestamp } from 'drizzle-orm/pg-core'
import { businessSchema } from '../../../../db/postgresql/business-schema'
import { enterprise } from '../../../../db/postgresql/enterprise-tables'

export const visit = businessSchema.table('enterprise_visit', {
  sourceId: integer('source_id').primaryKey(),
  enterpriseId: bigint('enterprise_id', { mode: 'number' }).notNull().references(() => enterprise.id),
  declareYear: integer('declare_year'),
  visitDate: date('visit_date'),
  visitType: integer('visit_type'),
  saveStatus: integer('save_status'),
  enterpriseAppealRecord: text('enterprise_appeal_record'),
  appealResolutionSuggestion: text('appeal_resolution_suggestion'),
})

export const transfer = businessSchema.table('enterprise_transfer', {
  sourceId: text('source_id').primaryKey(),
  enterpriseId: bigint('enterprise_id', { mode: 'number' }).notNull().references(() => enterprise.id),
  transferNo: text('transfer_no').notNull(),
  sourceVisitId: text('source_visit_id'),
  visitLinkStatus: text('visit_link_status').notNull(),
  reviewStatus: text('review_status').notNull(),
  transferNote: text('transfer_note'),
  reviewComment: text('review_comment'),
  submittedAt: timestamp('submitted_at', { mode: 'string' }),
  reviewedAt: timestamp('reviewed_at', { mode: 'string' }),
})
