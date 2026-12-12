import type { TaskSummary } from './task-summary'

export const TASK_EXPORTS = [
  { titleCode: 'little_giant', label: '专精特新“小巨人”', path: '/api/roster/exports/current/little-giant' },
  { titleCode: 'specialized_sme', label: '专精特新中小企业', path: '/api/roster/exports/current/specialized-sme' },
  { titleCode: 'innovative_sme', label: '创新型中小企业', path: '/api/roster/exports/current/innovative-sme' },
] as const
export type TaskExportTitle = typeof TASK_EXPORTS[number]['titleCode']

export const availabilityLabels = { available: '可下载', expired: '已过期，请重新生成', missing: '文件缺失，请重新生成' }

export function taskArtifactExpiry(task: TaskSummary): number {
  const artifact = task.export?.artifact
  if (artifact?.availability !== 'available') return Infinity
  const expiry = Date.parse(artifact.expiresAt)
  return Number.isFinite(expiry) ? expiry : Infinity
}
