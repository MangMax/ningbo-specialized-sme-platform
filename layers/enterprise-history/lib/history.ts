export const HISTORY_PULL = 'enterprise-history-pull'

export interface HistoryPullResult {
  visits: number
  transfers: number
  pending: number
  conflicts: number
  missing: number
}

declare module '../../core/lib/task-center' {
  interface TaskSummaryExtensions {
    enterpriseHistoryPull?: HistoryPullResult
  }
}

export const visitTypes: Record<number, string> = {
  1: '小升规培育', 2: '创新型培育', 3: '市专培育', 4: '小巨人培育', 5: '小巨人辅导', 6: '重点小巨人培育',
}

export const serviceJobs = [
  { kind: 'enterprise-demand-pull', label: '企业诉求同步', group: { id: 'demand', label: '企业诉求' },
    spec: 'demandPullSpec', pullDescription: '按原单更新诉求类型、备注和办理状态。' },
  { kind: 'training-assignment-pull', label: '专题培训同步', group: { id: 'training', label: '专题培训' },
    spec: 'trainingPullSpec', pullDescription: '同步培训任务及企业明细，保留各自时间和完成状态。' },
  { kind: 'service-team-pull', label: '服务团反馈同步', group: { id: 'service', label: '服务团' },
    spec: 'servicePullSpec', pullDescription: '按任务和轮次同步服务团反馈及审核意见。' },
] as const
