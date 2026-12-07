<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useId } from 'vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
import {
  AUTH_API_KEY_PRESETS,
  type AuthApiKeyPreset,
  type CreatedApiKeyResponse,
  type PublicApiKeySummary,
} from '#core/lib/admin-api-key-contract'
import { extractFetchErrorStatus } from '#core/lib/auth-redirect'
import { apiKeyPresetLabels, formatAdminActions, formatApiKeyChannels, formatApiKeyExpiry } from './admin-api-key-presentation'

defineProps<{ owner: string }>()
const emit = defineEmits<{ close: []; issued: [summary: PublicApiKeySummary] }>()

const id = useId()
const channels = ['REST', 'MCP', 'REST + MCP'] as const
const channel = shallowRef<(typeof channels)[number]>('REST')
const availablePresets = computed(() => (Object.keys(apiKeyPresetLabels) as AuthApiKeyPreset[])
  .filter(value => formatApiKeyChannels(AUTH_API_KEY_PRESETS[value].permissions) === channel.value))
const selectedPreset = shallowRef<AuthApiKeyPreset>()
const preset = computed(() => selectedPreset.value ?? availablePresets.value[0]!)
const permissions = computed(() => AUTH_API_KEY_PRESETS[preset.value].permissions)
const name = shallowRef('')
const expiry = shallowRef<string | number>('30')
const issuing = shallowRef(false)
const failed = shallowRef<'validation' | 'ambiguous' | false>(false)
const issued = shallowRef<PublicApiKeySummary>()
const secret = shallowRef('')
const copyStatus = shallowRef<{ text: string; ok: boolean } | null>(null)
let request: AbortController | undefined
const nameInputId = `${id}-name`
const copyButtonId = `${id}-copy-key`

function focusNameInput(event: Event) {
  event.preventDefault()
  void nextTick(() => {
    const target = issued.value ? copyButtonId : nameInputId
    document.getElementById(target)?.focus()
  })
}

function clearSecret() {
  request?.abort()
  secret.value = ''
  if (issued.value || issuing.value) emit('close')
}
onMounted(() => window.addEventListener('pagehide', clearSecret))
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', clearSecret)
  request?.abort()
  secret.value = ''
})

function selectChannel(value: (typeof channels)[number]) {
  channel.value = value
  selectedPreset.value = undefined
}

function clearValidationError() {
  if (failed.value === 'validation') failed.value = false
}

async function issue() {
  if (issuing.value || issued.value || !name.value.trim()) return
  issuing.value = true
  failed.value = false
  const controller = new AbortController()
  request = controller
  try {
    const { key, ...summary } = await globalThis.$fetch<CreatedApiKeyResponse>('/api/settings/api-keys', {
      method: 'POST',
      body: { name: name.value.trim(), preset: preset.value, expiresInDays: expiry.value === '' ? null : Number(expiry.value) },
      signal: controller.signal,
      cache: 'no-store',
      retry: 0,
    })
    if (controller.signal.aborted) return
    issued.value = summary
    secret.value = key
    emit('issued', summary)
    await nextTick()
    if (!controller.signal.aborted) document.getElementById(copyButtonId)?.focus()
  } catch (error) {
    if (!controller.signal.aborted) {
      failed.value = extractFetchErrorStatus(error) === 400 ? 'validation' : 'ambiguous'
    }
  } finally {
    issuing.value = false
  }
}

async function copyKey() {
  try {
    await navigator.clipboard.writeText(secret.value)
    copyStatus.value = { text: '已复制密钥', ok: true }
  } catch {
    copyStatus.value = { text: '复制失败，请选中密钥手动复制。', ok: false }
  }
}
</script>

<template>
  <ModalDialog
    :open="true"
    :title="issued ? '密钥已签发' : '签发 API 密钥'"
    :description="issued ? '请立即保存密钥。关闭后无法再次查看明文。' : `归属管理员 · ${owner}`"
    :prevent-close="issuing"
    size="sm"
    @update:open="emit('close')"
    @open-auto-focus="focusNameInput"
  >
    <div v-if="issued" class="space-y-3">
      <dl class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm wrap-anywhere">
        <dt class="text-muted-foreground">归属</dt><dd>{{ owner }}</dd>
        <dt class="text-muted-foreground">名称</dt><dd>{{ issued.name }}</dd>
        <dt class="text-muted-foreground">通道</dt><dd>{{ formatApiKeyChannels(issued.permissions) }}</dd>
        <dt class="text-muted-foreground">动作</dt><dd>{{ formatAdminActions(issued.permissions) }}</dd>
        <dt class="text-muted-foreground">有效期</dt><dd>{{ formatApiKeyExpiry(issued.expiresAt) }}</dd>
      </dl>
      <code v-if="secret" data-testid="issued-api-key" class="block rounded-md border bg-muted p-3 font-mono text-sm wrap-anywhere select-all">{{ secret }}</code>
      <p role="status" class="text-sm" :class="copyStatus ? (copyStatus.ok ? 'text-success' : 'text-destructive') : 'text-muted-foreground'">{{ copyStatus?.text ?? '' }}</p>
    </div>
    <form v-else :id="`${id}-issue`" @submit.prevent="issue">
      <FieldGroup class="gap-4">
        <Field>
          <FieldLabel :for="nameInputId">密钥名称</FieldLabel>
          <Input :id="nameInputId" v-model="name" required maxlength="100" :disabled="issuing" @update:model-value="clearValidationError" />
        </Field>
        <Field>
          <FieldLabel :for="`${id}-channel`">通道</FieldLabel>
          <Select :model-value="channel" :disabled="issuing" @update:model-value="selectChannel($event as typeof channel)">
            <SelectTrigger :id="`${id}-channel`" class="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="option in channels" :key="option" :value="option">{{ option }}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field>
          <FieldLabel :for="`${id}-preset`">权限预设</FieldLabel>
          <Select :model-value="preset" :disabled="issuing" @update:model-value="selectedPreset = $event as AuthApiKeyPreset">
            <SelectTrigger :id="`${id}-preset`" :aria-describedby="`${id}-actions`" class="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem v-for="option in availablePresets" :key="option" :value="option">{{ apiKeyPresetLabels[option] }}</SelectItem>
            </SelectContent>
          </Select>
          <FieldDescription :id="`${id}-actions`">允许动作 · {{ formatAdminActions(permissions) }}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel :for="`${id}-expiry`">有效期（天）</FieldLabel>
          <Input :id="`${id}-expiry`" v-model="expiry" type="number" min="1" max="3650" step="1" :aria-describedby="`${id}-expiry-help`" :disabled="issuing" @update:model-value="clearValidationError" />
          <FieldDescription :id="`${id}-expiry-help`">输入 1 至 3650 天，留空为长期有效。</FieldDescription>
        </Field>
        <FieldError v-if="failed === 'validation'">参数无效，请检查密钥名称或有效期后重试。</FieldError>
        <FieldError v-else-if="failed === 'ambiguous'">未能取得签发结果。请关闭弹窗刷新列表，确认密钥状态后再试。</FieldError>
      </FieldGroup>
    </form>
    <template #footer>
      <template v-if="issued">
        <Button type="button" variant="outline" @click="emit('close')">完成</Button>
        <Button :id="copyButtonId" type="button" :disabled="!secret" @click="copyKey">复制密钥</Button>
      </template>
      <template v-else>
        <Button type="button" variant="outline" :disabled="issuing" @click="emit('close')">取消</Button>
        <Button type="submit" :form="`${id}-issue`" :disabled="issuing || !name.trim() || failed === 'ambiguous'">{{ issuing ? '签发中…' : '签发' }}</Button>
      </template>
    </template>
  </ModalDialog>
</template>
