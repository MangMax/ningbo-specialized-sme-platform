import { ilike } from 'drizzle-orm'
import { storedFile } from '../../../../db/postgresql/file-tables'
import { countFileImportReferences } from '../../../sme-roster/public'
import type { FileCategoryServer } from '#core/server/utils/file-store-contract'

export const indicatorWorkbookFileCategory: FileCategoryServer = {
  id: 'economic-indicators',
  filters: [{ key: 'indicatorWorkbook', label: '指标原件', placeholder: '文件类型', width: 'w-28', options: [{ value: 'xlsx', label: 'XLSX 工作簿' }] }],
  postgres: {
    constraint: filters => filters.indicatorWorkbook?.includes('xlsx') ? ilike(storedFile.filename, '%.xlsx') : undefined,
    countReferences: (db, ids) => countFileImportReferences(db, 'indicator_workbook', ids),
  },
}
