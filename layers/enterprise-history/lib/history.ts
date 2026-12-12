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
