import type { SourceMetric } from '../../layers/economic-indicators/lib/source-metrics'
import { metrics } from '../../layers/economic-indicators/lib/metrics'
import { bigint, boolean, integer, numeric, text, timestamp } from 'drizzle-orm/pg-core'
import { businessSchema } from './business-schema'

const scopeColumns = () => ({
  enterpriseId: bigint('enterprise_id', { mode: 'number' }).notNull(),
  metric: text('metric', { enum: metrics }).notNull(),
  year: integer('year').notNull(),
  basis: text('basis').notNull(),
})

export const indicatorValue = businessSchema.table('enterprise_indicator_value', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
  ...scopeColumns(),
  metric: text('metric').$type<SourceMetric>().notNull(),
  sourceRowId: integer('source_row_id'),
  sourceUscc: text('source_uscc'),
  originalValue: text('original_value'),
  unit: text('unit').notNull(),
  amount: numeric('amount'),
  lower: numeric('lower_bound'),
  upper: numeric('upper_bound'),
  formula: text('formula'),
  numeratorId: bigint('numerator_id', { mode: 'number' }),
  denominatorId: bigint('denominator_id', { mode: 'number' }),
  unavailableReason: text('unavailable_reason'),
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
