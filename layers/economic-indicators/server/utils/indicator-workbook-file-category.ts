import { countFileImportReferences } from '../../../sme-roster/public'
import type { FileCategoryServer } from '#core/server/utils/file-store-contract'

export const indicatorWorkbookFileCategory: FileCategoryServer = {
  id: 'economic-indicators',
  postgres: {
    countReferences: (db, ids) => countFileImportReferences(db, 'indicator_workbook', ids),
  },
}
