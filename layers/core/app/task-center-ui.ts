import { inject, type Component, type InjectionKey } from 'vue'
import { getAppModules } from '../../../lib/app-modules'
import type { TaskSummary } from '../lib/task-center'

export interface TaskCenterUi {
  filter?: {
    key: string
    group: string
    label: string
    id: string
    ariaLabel: string
    options: { value: string; label: string }[]
  }
  link?: { group: string; to: string; label: string }
  status?(task: TaskSummary): string | undefined
  nextExpiry?(task: TaskSummary): number
  header?: Component
  summary?: Component
  actions?(task: TaskSummary): Component | undefined
  technical?: Component
}

export const taskCenterUiKey: InjectionKey<Record<string, TaskCenterUi>> = Symbol('task-center-ui')

export function useTaskCenterUi() {
  const installed = inject(taskCenterUiKey, {})
  const views = new Map(getAppModules().flatMap(({ id }) => installed[id] ? [[id, installed[id]] as const] : []))
  const viewFor = (task: TaskSummary) => task.module ? views.get(task.module) : undefined
  const nextExpiry = (task: TaskSummary) => viewFor(task)?.nextExpiry?.(task) ?? Infinity
  return { views, viewFor, nextExpiry }
}
