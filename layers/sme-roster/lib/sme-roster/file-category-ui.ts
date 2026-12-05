import { defineAsyncComponent } from 'vue'
import type { FileCategoryUi } from '../../../core/lib/core/file-category-ui'
import manifest from '../../manifest'

export const rosterFileCategoryUi = {
  id: manifest.id,
  name: manifest.name,
  ...manifest.fileCategories,
  columnSortFields: { published: 'year' },
  sortLabels: { name: '文件名', source: '来源', kind: '类别', year: '发布年份', batch: '发布批次', categoryState: '分类状态', parseState: '解析状态' },
  cells: defineAsyncComponent(() => import('../../app/components/sme-roster/RosterFileCells.vue')),
  expandedPanel: defineAsyncComponent(() => import('../../app/components/sme-roster/RosterFileSegmentsEditor.vue')),
  detailPanel: defineAsyncComponent(() => import('../../app/components/sme-roster/RosterFileDetailPanel.vue')),
  uploadDialog: defineAsyncComponent(() => import('../../app/components/sme-roster/RosterFileUploadDialog.vue')),
  appliesTo: file => 'categoryState' in file,
} satisfies FileCategoryUi
