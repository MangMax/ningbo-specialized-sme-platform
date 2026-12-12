<script setup lang="ts">
import { ref, toRef } from 'vue'
import { clientRequestReference } from '#core/lib/client-logging/request-reference'
import { fetchProtectedAppResource } from '#core/lib/admin-auth-client'
import { taskBrowserHeaders } from '#core/lib/task-center'
import { Button } from '#core/app/components/ui/button'
import { availabilityLabels, type TaskExportTitle } from '../../../lib/sme-roster/task-exports'
import type { TaskSummary } from '../../../lib/sme-roster/task-summary'
import { useRosterCurrentExport } from '../../composables/useRosterCurrentExport'

const props = defineProps<{
  task: TaskSummary
  current: boolean
  readOnlyReason: string
  dated: (iso: string | null | undefined) => string
}>()
const emit = defineEmits<{
  accepted: [query: Record<string, string | number | undefined>]
  notice: [text: string, jobId?: string, tone?: 'status' | 'alert']
  refresh: []
}>()
const readOnlyReason = toRef(props, 'readOnlyReason')
function regenerate(task: TaskSummary) {
  const code = task.export?.titleCode as TaskExportTitle | null | undefined
  if (code) void submitExport(code, task.id)
}
const { submitting, disabledReason: exportDisabledReason, submitExport: requestExport, discovering, discoveryFailed, discoverExports } = useRosterCurrentExport(readOnlyReason)
const { $clientErrors } = useNuxtApp()
const downloading = ref(false)
async function submitExport(code: TaskExportTitle, regenerateOf: string) {
  emit('notice', '')
  const result = await requestExport(code, regenerateOf)
  if (!result) return
  if ('error' in result) { emit('notice', result.error, '', 'alert'); return }
  emit('notice', '导出已受理；可以离开，稍后从后台任务取回。', result.jobId)
  emit('accepted', { tab: 'sme-roster', group: 'export', state: undefined, titleCode: code, page: 1, job: result.jobId })
}
async function downloadExport(task: TaskSummary) {
  const artifact = task.export?.artifact
  if (downloading.value || !task.export?.canDownload || !artifact || artifact.availability !== 'available' || artifact.id !== task.id || artifact.downloadUrl !== `/api/job-artifacts/${task.id}`) return
  let relatedRequestId: string | undefined
  downloading.value = true; emit('notice', '')
  try {
    const response = await fetchProtectedAppResource(artifact.downloadUrl, { headers: taskBrowserHeaders, cache: 'no-store' })
    relatedRequestId = clientRequestReference(response.headers.get('x-request-id'))
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' || !response.headers.get('content-disposition')?.includes(`filename="${artifact.filename}"`)) throw new Error('Invalid artifact response')
    const bytes = await response.arrayBuffer()
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
    if (bytes.byteLength !== artifact.size || sha256 !== artifact.sha256) throw new Error('Artifact integrity mismatch')
    const url = URL.createObjectURL(new Blob([bytes], { type: response.headers.get('content-type')! }))
    const link = document.createElement('a'); link.href = url; link.download = artifact.filename; document.body.append(link); link.click(); link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    emit('notice', 'Excel 已校验并下载；有效期内可重复下载。', task.id)
  } catch {
    $clientErrors?.reportInteractionFailure('task_artifact_download', relatedRequestId)
    emit('notice', '下载未完成或文件校验失败。请刷新任务并核对产物可用性；过期或缺失时请重新生成。', task.id, 'alert')
    emit('refresh')
  } finally { downloading.value = false }
}
// Every disabled action names its reason beside itself; disabled buttons receive
// neither pointer nor focus events, so a tooltip could never explain them.
const downloadReason = (task: TaskSummary) => {
  const artifact = task.export?.artifact
  if (!artifact) return '尚无完整产物；失败或取消不会发布文件，可重新生成新的导出。'
  if (artifact.availability !== 'available') return availabilityLabels[artifact.availability]
  if (readOnlyReason.value) return readOnlyReason.value
  if (!task.export?.canDownload) return '服务端当前未开放该产物的下载。'
  return ''
}
const regenerateReason = (task: TaskSummary) => {
  if (task.export?.titleCode && exportDisabledReason(task.export.titleCode as TaskExportTitle)) return exportDisabledReason(task.export.titleCode as TaskExportTitle)
  if (readOnlyReason.value) return readOnlyReason.value
  if (!task.export?.canRegenerate) return task.state === 'queued' || task.state === 'running' ? '任务仍在执行，结束后才能重新生成。' : '当前状态不支持重新生成。'
  return ''
}
</script>

<template>
  <template v-if="task.export">
    <Button :disabled="!current || downloading || !task.export.canDownload" @click="downloadExport(task)">{{ downloading ? '校验下载中…' : '下载 Excel' }}</Button>
    <Button variant="outline" :disabled="!current || submitting || !task.export.canRegenerate || !task.export.titleCode || !!exportDisabledReason(task.export.titleCode as TaskExportTitle)" @click="regenerate(task)">重新生成</Button>
    <Button v-if="discoveryFailed" variant="outline" :disabled="discovering" @click="discoverExports">重新发现导出能力</Button>
    <div data-testid="export-artifact" class="flex w-full min-w-0 flex-col gap-2">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <span class="text-foreground font-medium">{{ task.export.artifact ? availabilityLabels[task.export.artifact.availability] : '尚无可下载的完整产物' }}</span>
        <span v-if="task.export.artifact" class="text-muted-foreground break-all">{{ task.export.artifact.filename }} · 保留至 {{ dated(task.export.artifact.expiresAt) }}</span>
      </div>
      <!-- Disabled actions explain themselves here, next to the controls. -->
      <div class="flex flex-col gap-1" data-testid="export-actions">
        <p v-if="downloadReason(task)" class="text-muted-foreground text-sm">下载 Excel：{{ downloadReason(task) }}</p>
        <p v-if="regenerateReason(task)" class="text-muted-foreground text-sm">重新生成：{{ regenerateReason(task) }}</p>
      </div>
    </div>
  </template>
</template>
