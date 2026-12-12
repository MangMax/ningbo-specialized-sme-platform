<script setup lang="ts">
import { clientRequestReference } from '#core/lib/client-logging/request-reference'
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useTaskCenterUi } from '#core/app/task-center-ui'
import { taskBrowserHeaders as headers, TASK_STATES, type TaskSummary } from '#core/lib/task-center'
import { getTaskKind } from '#core/lib/task-catalog'
import { useTaskSnapshot } from '#core/app/composables/useTaskSnapshot'
import DisclosurePanel from '#core/app/components/DisclosurePanel.vue'
import { Button } from '#core/app/components/ui/button'
import { Badge } from '#core/app/components/ui/badge'
import { Card, CardHeader, CardDescription, CardContent } from '#core/app/components/ui/card'
import { Alert, AlertTitle, AlertDescription } from '#core/app/components/ui/alert'
import { Separator } from '#core/app/components/ui/separator'

const props = defineProps<{
  id: string
  dated?: (iso: string | null | undefined) => string
}>()
const router = useRouter()
const emit = defineEmits<{ close: []; changed: [] }>()

const { $clientErrors } = useNuxtApp()
const key = computed(() => props.id)
const { viewFor, nextExpiry } = useTaskCenterUi()
const { data, sourceKey, loading, failed, error, refresh: reload } = useTaskSnapshot(
  key,
  signal => $fetch<TaskSummary>(`/api/task-center/${encodeURIComponent(props.id)}`, { headers, signal }),
  nextExpiry,
)
function refresh() { void reload() }

const pending = ref(false)
const cancelRequested = ref(false)
const notice = ref('')
const showTechnical = ref(false)
const view = computed(() => data.value && viewFor(data.value))
const detail = ref<HTMLElement | null>(null)
async function revealResult(to: string) {
  const hash = router.resolve(to).hash
  if (!hash) return
  await nextTick()
  const section = document.getElementById(hash.slice(1))
  if (!section || !detail.value?.contains(section)) return
  section.scrollIntoView({ block: 'start' })
  section.focus({ preventScroll: true })
}

// A cancel request is only a request: only the server can say whether the task
// reached the cancelled terminal state. The card's report therefore follows the
// state the server last reported, instead of repeating the moment the request
// was accepted — so it cannot keep saying "not yet cancelled" after the task is
// cancelled, and it cannot claim a cancellation when the task finished first.
const cancelReport = computed(() => {
  if (!cancelRequested.value) return ''
  const state = data.value?.state
  if (state === 'cancelled') return '已取消：任务已进入取消终态。'
  if (state === 'done' || state === 'failed') return `取消请求未在检查点前生效：任务已${TASK_STATES[state]}。`
  return '已请求取消，等待服务端检查点；任务尚未进入取消终态。'
})

watch(key, () => { notice.value = ''; cancelRequested.value = false; showTechnical.value = false })

const displayKind = computed(() => {
  const kind = data.value?.kind
  if (!kind) return ''
  // Unknown kinds stay readable but must not pretend to be a known business type.
  return getTaskKind(kind)?.label ?? kind
})
const retry = computed(() => {
  const spec = data.value && getTaskKind(data.value.kind)
  if (spec?.pullDescription) return { label: '重试同步', notice: '同步重试已受理，将重新读取旧源，保留已提交的更新。' }
  return spec?.retry ?? { label: '重试', notice: '重试已受理。' }
})
const inFlight = computed(() => !!data.value && (data.value.state === 'queued' || data.value.state === 'running'))
// `capabilities` is required by TaskSummary, but a partial/older payload must
// degrade to "no actions" rather than throw while rendering.
const capabilities = computed(() => data.value?.capabilities)
const canCancel = computed(() => !!capabilities.value?.cancel && inFlight.value && current.value)
const canRetry = computed(() => !!capabilities.value?.retry && !inFlight.value && current.value)
const showActions = computed(() => canCancel.value || canRetry.value)
const cancellationPendingLabel = computed(() => cancelRequested.value && inFlight.value)
const current = computed(() => data.value?.id === props.id && sourceKey.value === key.value && !failed.value)
const actionReason = computed(() => {
  const state = data.value?.state
  if (!current.value || (!showActions.value && state !== 'failed' && state !== 'cancelled')) return ''
  return capabilities.value?.reason ?? ''
})
const links = computed(() => (data.value?.links ?? []).filter(link => router.resolve(link.to).matched.length))

function taskStateVariant(state: TaskSummary['state']) {
  if (state === 'done') return 'success'
  if (state === 'running' || state === 'queued') return 'info'
  if (state === 'failed') return 'error'
  return 'warning'
}

function format(iso: string | null | undefined, empty: string) {
  if (!iso) return empty
  return props.dated?.(iso) ?? iso
}

async function act(action: 'cancel' | 'retry') {
  if (!data.value || !capabilities.value || !current.value || pending.value || !capabilities.value[action]) return
  let relatedRequestId: string | undefined
  pending.value = true; notice.value = ''
  // A new action supersedes the previous report: the cancel fact and the retry
  // report never speak at the same time.
  cancelRequested.value = false
  try {
    const result = await $fetch<{ cancelRequested?: boolean }>(`/api/task-center/${props.id}/${action}`, { method: 'POST', headers, body: {}, onResponse: ({ response }) => { relatedRequestId = clientRequestReference(response.headers.get('x-request-id')) } })
    // Only the server's own answer may claim that a cancellation is pending.
    cancelRequested.value = action === 'cancel' && !!result.cancelRequested
    if (!cancelRequested.value) {
      notice.value = action === 'retry'
        ? retry.value.notice
        : '服务端已处理取消请求。'
    }
    await reload(); emit('changed')
  } catch {
    $clientErrors?.reportInteractionFailure(action === 'cancel' ? 'task_cancel' : 'task_retry', relatedRequestId)
    notice.value = '操作未受理。请刷新任务状态后再试。'
  }
  finally { pending.value = false }
}
</script>

<template>
  <section ref="detail" aria-label="任务执行详情" class="min-w-0">
    <Card class="min-w-0 gap-0 border-0 bg-transparent py-0 shadow-none">
      <CardHeader class="flex flex-col gap-2 px-0 pt-0 pb-4">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="flex min-w-0 flex-col gap-1">
            <CardDescription v-if="data" class="flex flex-wrap items-center gap-2">
              <span class="text-foreground font-medium">{{ displayKind }}</span>
              <!-- The task's own name often restates its kind; show it only when it adds something. -->
              <template v-if="data.label && data.label !== displayKind">
                <span class="text-muted-foreground">·</span>
                <span>{{ data.label }}</span>
              </template>
              <Badge :variant="taskStateVariant(data.state)">{{ TASK_STATES[data.state] }}</Badge>
            </CardDescription>
          </div>
          <Button variant="ghost" size="sm" @click="emit('close')">关闭详情</Button>
        </div>
      </CardHeader>
      <CardContent class="flex min-w-0 flex-col gap-4 px-0 pb-0">
        <TableFailureState v-if="failed" :error="error" title="详情加载失败或任务不存在" :compact="!!data" :pending="loading" description="已保留请求的任务编号。可重试；旧详情不会用于当前任务的操作。" @retry="refresh" />
        <p v-else-if="loading && !data" role="status">正在读取任务详情…</p>

        <template v-if="data">
          <p v-if="!current" role="status" class="text-muted-foreground text-sm">正在读取最新详情，暂时显示上次结果。</p>
          <p v-else-if="inFlight" class="text-muted-foreground text-sm">关闭详情后，任务会继续执行。</p>

          <TaskProgress v-if="data.progress?.stage" :progress="data.progress" />
          <component :is="view.summary" v-if="view?.summary" :data="data" />
          <Alert v-if="data.error" variant="destructive"><AlertTitle>任务错误</AlertTitle><AlertDescription>{{ data.error }}</AlertDescription></Alert>

          <slot v-if="$slots.summary" name="summary" :task="data" :current="current" :refresh="refresh" />

          <div v-if="showActions || actionReason || $slots.actions" class="flex flex-col gap-3" data-testid="task-actions">
            <div class="flex flex-wrap items-center gap-2">
              <template v-if="canCancel">
                <Button variant="outline" :disabled="pending || cancellationPendingLabel" @click="act('cancel')">
                  {{ cancellationPendingLabel ? '已请求取消' : '请求取消' }}
                </Button>
              </template>
              <Button v-if="canRetry" variant="outline" :disabled="pending" @click="act('retry')">{{ retry.label }}</Button>
              <slot name="actions" :actions="view?.actions?.(data)" :task="data" :current="current" :refresh="refresh" />
            </div>
            <p v-if="actionReason" class="text-muted-foreground text-sm">{{ actionReason }}</p>
          </div>

          <p v-if="cancelReport || notice" role="status" data-testid="task-notice" class="text-sm">{{ cancelReport || notice }}</p>

          <div class="flex flex-wrap gap-3">
            <NuxtLink v-if="current && data.id" :to="{ path: '/logs', query: { taskId: data.id } }" class="text-primary text-sm underline underline-offset-4">查看关联运行日志</NuxtLink>
            <NuxtLink v-for="link in links" :key="link.to" :to="link.to" @click="revealResult(link.to)" class="text-primary text-sm underline underline-offset-4">{{ link.label }}</NuxtLink>
          </div>

          <Separator />
          <DisclosurePanel v-model:open="showTechnical">
            <template #trigger><span class="text-sm">核对信息</span></template>
            <dl class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
              <dt class="text-muted-foreground">类型</dt><dd class="break-all">{{ displayKind }}</dd>
              <dt class="text-muted-foreground">任务编号</dt><dd class="break-all font-mono text-xs">{{ data.id }}</dd>
              <dt class="text-muted-foreground">创建</dt><dd><time :datetime="data.createdAt">{{ format(data.createdAt, '未记录') }}</time></dd>
              <dt class="text-muted-foreground">开始</dt><dd><time v-if="data.startedAt" :datetime="data.startedAt">{{ format(data.startedAt, '') }}</time><template v-else>尚未开始</template></dd>
              <dt class="text-muted-foreground">结束</dt><dd><time v-if="data.finishedAt" :datetime="data.finishedAt">{{ format(data.finishedAt, '') }}</time><template v-else>尚未结束</template></dd>
              <component :is="view.technical" v-if="view?.technical" :data="data" :format="format" />
            </dl>
          </DisclosurePanel>
          <div class="flex flex-wrap gap-2"><Button variant="outline" :disabled="loading" @click="refresh">刷新详情</Button></div>
        </template>
        <div v-else class="flex flex-wrap gap-2"><Button variant="outline" :disabled="loading" @click="refresh">刷新详情</Button></div>
      </CardContent>
    </Card>
  </section>
</template>
