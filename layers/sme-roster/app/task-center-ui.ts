import type { TaskCenterUi } from '#core/app/task-center-ui'
import { ENTERPRISE_LIST_TITLE } from '../lib/labels'
import { ROSTER_LEDGER_PATH } from '../lib/sme-roster/routes'
import { TASK_EXPORTS, availabilityLabels, taskArtifactExpiry } from '../lib/sme-roster/task-exports'
import TaskExportBar from './components/tasks/TaskExportBar.vue'
import TaskResults from './components/tasks/TaskResults.vue'
import TaskExportActions from './components/tasks/TaskExportActions.vue'
import TaskExportDetails from './components/tasks/TaskExportDetails.vue'

export const rosterTaskUi: TaskCenterUi = {
  filter: {
    key: 'titleCode', group: 'export', label: '称号', id: 'export-title-filter', ariaLabel: '导出称号',
    options: TASK_EXPORTS.map(entry => ({ value: entry.titleCode, label: entry.label })),
  },
  link: { group: 'platform', to: ROSTER_LEDGER_PATH, label: ENTERPRISE_LIST_TITLE },
  status: task => task.export?.artifact ? availabilityLabels[task.export.artifact.availability] : undefined,
  nextExpiry: taskArtifactExpiry,
  header: TaskExportBar,
  summary: TaskResults,
  actions: task => task.export ? TaskExportActions : undefined,
  technical: TaskExportDetails,
}
