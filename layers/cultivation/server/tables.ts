import { bigint, integer, numeric, text, timestamp } from 'drizzle-orm/pg-core'
import { businessSchema } from '../../../db/postgresql/business-schema'

export const membership = businessSchema.table('cultivation_membership', {
  sourceId: numeric('source_id', { precision: 20, scale: 0 }).primaryKey(),
  enterpriseId: bigint('enterprise_id', { mode: 'number' }).notNull(),
  libraryCode: text('library_code'),
  batch: text('batch'),
  remark: text('remark'),
})

export const application = businessSchema.table('cultivation_application', {
  sourceId: integer('source_id').primaryKey(),
  enterpriseId: bigint('enterprise_id', { mode: 'number' }).notNull(),
  declareYear: integer('declare_year'),
})

export const session = businessSchema.table('mentoring_session', {
  sourceId: integer('source_id').primaryKey(),
  applicationId: integer('application_id').notNull(),
  roundNumber: integer('round_number'),
  conductedAt: timestamp('conducted_at', { mode: 'string' }),
  issueDescription: text('issue_description'),
  nextStepSuggestion: text('next_step_suggestion'),
  organizerOpinion: text('organizer_opinion'),
  departmentOpinion: text('department_opinion'),
})
