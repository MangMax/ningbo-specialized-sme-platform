import { bigint, boolean, integer, numeric, text, timestamp } from 'drizzle-orm/pg-core'
import { businessSchema } from './business-schema'

const scopeColumns = () => ({
  enterpriseId: bigint('enterprise_id', { mode: 'number' }).notNull(),
  metric: text('metric', { enum: ['revenue'] }).notNull(),
  year: integer('year').notNull(),
  basis: text('basis').notNull(),
})

export const indicatorValue = businessSchema.table('enterprise_indicator_value', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  ...scopeColumns(),
  originalValue: text('original_value'),
  unit: text('unit').notNull(),
  amount: numeric('amount'),
  lower: numeric('lower_bound'),
  upper: numeric('upper_bound'),
  material: text('material').notNull(),
  locator: text('locator').notNull(),
})

export const indicatorAdoption = businessSchema.table('enterprise_indicator_adoption', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  ...scopeColumns(),
  valueId: bigint('value_id', { mode: 'number' }).notNull(),
  isCurrent: boolean('is_current').notNull().default(true),
  actor: text('actor').notNull(),
  adoptedAt: timestamp('adopted_at', { withTimezone: true }).notNull().defaultNow(),
  reason: text('reason').notNull(),
})
