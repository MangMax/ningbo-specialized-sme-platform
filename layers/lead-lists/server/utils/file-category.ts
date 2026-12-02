import { count, inArray } from 'drizzle-orm'
import { QueryBuilder } from 'drizzle-orm/pg-core'
import { storedFile as postgresStoredFile } from '../../../../db/postgresql/file-tables'
import { postgresLeadListVersionSource } from '../../../../db/postgresql/lead-tables'
import type { FileCategoryServer } from '../../../core/server/utils/file-store-contract'
import manifest from '../../manifest'

export const leadListFileServerCategory = {
  id: manifest.id,
  ...manifest.fileCategories,
  postgres: {
    async countReferences(db, ids) {
      const rows = await db.select({ id: postgresLeadListVersionSource.fileId, referenceCount: count() }).from(postgresLeadListVersionSource)
        .where(inArray(postgresLeadListVersionSource.fileId, ids)).groupBy(postgresLeadListVersionSource.fileId)
      return new Map(rows.map(({ id, referenceCount }) => [id, referenceCount]))
    },
    constraint(filters) {
      if (filters.leadListUsage?.includes('source')) {
        const sources = new QueryBuilder().select({ id: postgresLeadListVersionSource.fileId }).from(postgresLeadListVersionSource)
        return inArray(postgresStoredFile.id, sources)
      }
    },
  },
} satisfies FileCategoryServer
