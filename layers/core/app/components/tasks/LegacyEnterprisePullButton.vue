<script setup lang="ts">
import { ref } from 'vue'
import ModalDialog from '../ModalDialog.vue'
import { Alert, AlertDescription, AlertTitle } from '../ui/alert'
import { Button, type ButtonVariants } from '../ui/button'
import { isJobId } from '../../../lib/job'
import { LEGACY_ENTERPRISE_PULL_KIND } from '../../../lib/legacy-enterprise-pull'

withDefaults(defineProps<{
  disabled?: boolean
  label?: string
  variant?: ButtonVariants['variant']
  size?: ButtonVariants['size']
}>(), {
  disabled: false,
  label: '拉取旧源企业资料',
  variant: 'default',
  size: 'sm',
})

const emit = defineEmits<{ accepted: [jobId: string] }>()
const open = ref(false)
const submitting = ref(false)
const failure = ref('')
let requestId: string | undefined

function openConfirm() {
  if (submitting.value) return
  failure.value = ''
  open.value = true
}

function closeConfirm() {
  if (submitting.value) return
  open.value = false
  failure.value = ''
}

async function pull() {
  if (submitting.value) return
  submitting.value = true
  failure.value = ''
  try {
    requestId ??= crypto.randomUUID()
    const response = await $fetch.raw<{ jobId: string }>('/api/jobs', {
      method: 'POST',
      body: { kind: LEGACY_ENTERPRISE_PULL_KIND, params: { clientRequestId: requestId } },
      retry: 0,
    })
    if (response.status !== 202 || !isJobId(response._data?.jobId)) throw new Error('Missing job receipt')
    requestId = undefined
    open.value = false
    emit('accepted', response._data.jobId)
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status
    if (status === 409) {
      requestId = undefined
      failure.value = '此部署尚未配置受控旧源，请联系管理员核对只读旧源连接后再试。'
    } else if (status === 429) {
      requestId = undefined
      failure.value = '已有旧源企业同步任务正在排队或运行，请等待当前任务结束后再发起。'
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
      {{ submitting ? '正在提交…' : label }}
    </Button>

    <ModalDialog
      :open="open"
      title="确认拉取旧源企业资料"
      description="从受控只读旧源单向更新企业基础库中的已核准基本资料。"
      size="sm"
      :prevent-close="submitting"
      stop-escape-propagation
      content-test-id="legacy-pull-confirm-dialog"
      @update:open="value => { if (!value) closeConfirm() }"
    >
      <div class="flex flex-col gap-3 text-sm">
        <ul class="text-muted-foreground list-disc space-y-1.5 pl-4 leading-relaxed">
          <li>按统一社会信用代码唯一匹配在库企业，直接更新名称、区县、乡镇（街道）、行业与注册地址。</li>
          <li>不新增企业，不覆盖本地经营地址、别名、入库来源及称号决定；字段异常项保留本地原值。</li>
          <li>任务分批提交写入；若中途失败或取消，已提交批次保留在企业基础库，不回滚。</li>
        </ul>

        <Alert v-if="failure" variant="destructive" role="alert" data-testid="legacy-pull-error">
          <AlertTitle>提交未受理</AlertTitle>
          <AlertDescription>{{ failure }}</AlertDescription>
        </Alert>
      </div>

      <template #footer>
        <Button type="button" variant="outline" :disabled="submitting" @click="closeConfirm">
          取消
        </Button>
        <Button
          type="button"
          :disabled="submitting"
          data-testid="legacy-pull-confirm-submit"
          @click="pull"
        >
          {{ submitting ? '正在提交…' : failure ? '重试提交' : '确认拉取' }}
        </Button>
      </template>
    </ModalDialog>
  </div>
</template>
