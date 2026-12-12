export const LEGACY_ENTERPRISE_PULL_KIND = 'legacy-enterprise-pull'

export interface LegacyEnterprisePullResult {
  committedAt: string
  updated: number
  pending: number
  fieldIssues: number
}

declare module './task-center' {
  interface TaskSummaryExtensions {
    legacyPull?: { scheduled: boolean; reopened: boolean; lastSuccessAt: string | null }
    legacyEnterprisePull?: LegacyEnterprisePullResult
  }
}
