<script setup lang="ts">
import { ref } from 'vue'
import { Button } from '../ui/button'
import { isJobId } from '../../../lib/job'
import { LEGACY_ENTERPRISE_PULL_KIND } from '../../../lib/legacy-enterprise-pull'

defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ accepted: [jobId: string] }>()
const submitting = ref(false)
const failure = ref('')
let requestId: string | undefined

async function pull() {
  if (submitting.value) return
  submitting.value = true
  failure.value = ''
  try {
    requestId ??= crypto.randomUUID()
    const response = await $fetch.raw<{ jobId: string }>('/api/jobs', {
      method: 'POST', body: { kind: LEGACY_ENTERPRISE_PULL_KIND, params: { clientRequestId: requestId } }, retry: 0,
    })
    if (response.status !== 202 || !isJobId(response._data?.jobId)) throw new Error('Missing job receipt')
    requestId = undefined
    emit('accepted', response._data.jobId)
  } catch (error) {
    const status = (error as { response?: { status?: number } }).response?.status
    failure.value = status === 409 ? '此部署尚未配置受控旧源。'
      : status === 429 ? '已有旧源同步在执行，请稍后重试。'
        : '未确认本次拉取已受理，请重试。'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="flex min-w-0 flex-wrap items-center gap-2">
    <Button size="sm" :disabled="disabled || submitting" @click="pull">
      {{ submitting ? '正在提交…' : failure ? '重试拉取旧源' : '拉取旧源企业资料' }}
    </Button>
    <p v-if="failure" role="alert" class="text-sm text-destructive">{{ failure }}</p>
  </div>
</template>
