<script setup lang="ts">
import { computed, ref } from 'vue'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import type { AppJobKind } from '../../../lib/core/module-registry'
import ModalDialog from '../ModalDialog.vue'
import TableFailureState from '../TableFailureState.vue'
import { Alert, AlertDescription, AlertTitle } from '../ui/alert'
import { Button, type ButtonVariants } from '../ui/button'
import { isJobId } from '../../../lib/job'
import { LEGACY_ENTERPRISE_PULL_KIND } from '../../../lib/legacy-enterprise-pull'

const props = withDefaults(defineProps<{
  jobs: AppJobKind[]
  disabled?: boolean
  label?: string
  variant?: ButtonVariants['variant']
  size?: ButtonVariants['size']
}>(), {
  disabled: false,
  variant: 'default',
  size: 'sm',
})

const emit = defineEmits<{ accepted: [jobId: string, label: string] }>()
const selection = ref('')
const selected = computed(() => props.jobs.find(job => job.kind === selection.value) ?? props.jobs[0]!)
const buttonTitle = computed(() => props.jobs.length > 1 ? '拉取旧源数据'
  : selected.value.kind === LEGACY_ENTERPRISE_PULL_KIND ? '拉取旧源企业资料' : selected.value.label)
const open = ref(false)
const submitting = ref(false)
const failure = ref('')
const requests = new Map<string, string>()

type Submission = { kind: string; canSubmit: boolean; submissionReason: string | null }
const kinds = ref<Submission[]>([])
const checking = ref(false)
const checkFailed = ref(false)
const capability = computed(() => kinds.value.find(job => job.kind === selected.value.kind))
const canSubmit = computed(() => !props.disabled && !checking.value && !checkFailed.value
  && capability.value?.canSubmit === true)

async function checkSubmission() {
  if (checking.value) return
  checking.value = true
  try {
    const result = await $fetch<{ kinds: Submission[] }>('/api/jobs/kinds', { retry: 0 })
    kinds.value = result.kinds
    checkFailed.value = false
  } catch {
    checkFailed.value = true
  } finally {
    checking.value = false
  }
}

function openConfirm() {
  if (submitting.value) return
  failure.value = ''
  open.value = true
  void checkSubmission()
}

function closeConfirm() {
  if (submitting.value) return
  open.value = false
  failure.value = ''
}

async function pull() {
  if (submitting.value || !canSubmit.value) return
  submitting.value = true
  failure.value = ''
  const { kind, label } = selected.value
  try {
    const requestId = requests.get(kind) ?? crypto.randomUUID()
    requests.set(kind, requestId)
    const response = await $fetch.raw<{ jobId: string }>('/api/jobs', {
      method: 'POST',
      body: { kind, params: { clientRequestId: requestId } },
      retry: 0,
    })
    if (response.status !== 202 || !isJobId(response._data?.jobId)) throw new Error('Missing job receipt')
    requests.delete(kind)
    open.value = false
    emit('accepted', response._data.jobId, label)
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status
    if (status === 401) {
      failure.value = '登录已失效，请重新登录后再提交。'
    } else if (status === 403 || status === 409) {
      requests.delete(kind)
      failure.value = '本次拉取未获受理，请核对权限和旧源配置后重试。'
      await checkSubmission()
    } else if (status === 429) {
      requests.delete(kind)
      failure.value = '已有同类任务正在排队或运行，请等待当前任务结束后再发起。'
    } else {
      failure.value = '未确认本次拉取已受理，请重试；重试将复用本次请求标识，不会重复入队。'
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="inline-flex min-w-0 items-center">
    <Button
      type="button"
      :variant="variant"
      :size="size"
      :disabled="disabled || submitting"
      data-testid="legacy-pull-trigger"
      @click="openConfirm"
    >
      {{ submitting ? '正在提交…' : label ?? buttonTitle }}
    </Button>

    <ModalDialog
      :open="open"
      title="确认拉取旧源数据"
      description="只读取旧系统，更新本系统中已匹配企业的资料。"
      size="sm"
      :prevent-close="submitting"
      stop-escape-propagation
      content-test-id="legacy-pull-confirm-dialog"
      @update:open="value => { if (!value) closeConfirm() }"
    >
      <div class="flex flex-col gap-3 text-sm">
        <Select v-if="jobs.length > 1" :model-value="selected.kind" :disabled="submitting"
          @update:model-value="selection = String($event); failure = ''">
          <SelectTrigger aria-label="拉取内容" class="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem v-for="job in jobs" :key="job.kind" :value="job.kind">{{ job.label }}</SelectItem>
          </SelectContent>
        </Select>
        <p v-else class="font-medium">{{ selected.label }}</p>
        <p>{{ selected.pullDescription }}</p>
        <p class="text-muted-foreground">中途失败或取消时，已提交的批次仍会保留。</p>

        <TableFailureState
          v-if="checkFailed"
          title="无法确认能否拉取"
          description="请重新加载后再提交。"
          :pending="checking"
          @retry="checkSubmission"
        />
        <p v-else-if="checking" role="status">正在检查能否拉取…</p>
        <p v-else-if="!capability?.canSubmit" role="status" class="text-warning">
          {{ capability?.submissionReason ?? '当前部署暂不支持此拉取任务。' }}
        </p>
        <Alert v-else-if="failure" variant="destructive" role="alert" data-testid="legacy-pull-error">
          <AlertTitle>拉取提交遇到问题</AlertTitle>
          <AlertDescription>{{ failure }}</AlertDescription>
        </Alert>
      </div>

      <template #footer>
        <Button type="button" variant="outline" :disabled="submitting" @click="closeConfirm">
          取消
        </Button>
        <Button
          type="button"
          :disabled="submitting || !canSubmit"
          data-testid="legacy-pull-confirm-submit"
          @click="pull"
        >
          {{ submitting ? '正在提交…' : failure ? '重试提交' : '确认拉取' }}
        </Button>
      </template>
    </ModalDialog>
  </div>
</template>
