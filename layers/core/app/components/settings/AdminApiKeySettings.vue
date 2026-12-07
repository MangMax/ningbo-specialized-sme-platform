<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { KeyRound, RefreshCw } from '@lucide/vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import SectionCard from '#core/app/components/SectionCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import LoadingIndicator from './LoadingIndicator.vue'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '#core/app/components/ui/empty'
import { FULL_ADMIN_SESSION_PERMISSIONS, type PublicApiKeySummary } from '#core/lib/admin-api-key-contract'
import { extractFetchErrorStatus } from '#core/lib/auth-redirect'
import IssueAdminApiKeyDialog from './IssueAdminApiKeyDialog.vue'
import { formatAdminActions, formatApiKeyChannelPreset, formatApiKeyExpiry } from './admin-api-key-presentation'

const props = defineProps<{ name: string; email: string }>()
const owner = computed(() => props.name === props.email ? props.email : `${props.name}（${props.email}）`)
const items = shallowRef<PublicApiKeySummary[] | null>(null)
const loading = shallowRef(true)
const listError = shallowRef<unknown>()
const issueOpen = shallowRef(false)
const revokeTarget = shallowRef<PublicApiKeySummary>()
const revoking = shallowRef(false)
const revokeFailed = shallowRef(false)
const announcement = shallowRef('')
const listRequest = new AbortController()
let opener: HTMLElement | undefined

async function load() {
  loading.value = true
  listError.value = undefined
  try {
    const result = await globalThis.$fetch<{ items: PublicApiKeySummary[] }>('/api/settings/api-keys', {
      cache: 'no-store', signal: listRequest.signal,
    })
    if (!listRequest.signal.aborted) items.value = result.items
  } catch (error) {
    if (!listRequest.signal.aborted) listError.value = error
  } finally {
    loading.value = false
  }
}
onMounted(load)
onBeforeUnmount(() => listRequest.abort())

function keyStatus(item: PublicApiKeySummary) {
  if (!item.enabled) return '已撤销'
  if (item.expiresAt && Date.parse(item.expiresAt) <= Date.now()) return '已过期'
  return '有效'
}

function openIssue(event: MouseEvent) {
  opener = event.currentTarget as HTMLElement
  issueOpen.value = true
}

function closeIssue() {
  issueOpen.value = false
  void nextTick(() => { if (opener?.isConnected) opener.focus() })
}

function openRevoke(item: PublicApiKeySummary, event: MouseEvent) {
  opener = event.currentTarget as HTMLElement
  revokeFailed.value = false
  revokeTarget.value = item
}

function restoreFocus(event: Event) {
  event.preventDefault()
  void nextTick(() => { if (opener?.isConnected) opener.focus() })
}

function onIssue(summary: PublicApiKeySummary) {
  items.value = [summary, ...(items.value ?? []).filter(item => item.id !== summary.id)]
}

async function revoke() {
  const target = revokeTarget.value
  if (!target || revoking.value) return
  revoking.value = true
  revokeFailed.value = false
  try {
    await globalThis.$fetch(`/api/settings/api-keys/${encodeURIComponent(target.id)}`, { method: 'DELETE', cache: 'no-store', retry: 0 })
    items.value = (items.value ?? []).map(item => item.id === target.id ? { ...item, enabled: false } : item)
    announcement.value = `已撤销 ${target.name || '该密钥'}。`
    revokeTarget.value = undefined
  } catch {
    revokeFailed.value = true
  } finally {
    revoking.value = false
  }
}
</script>

<template>
  <div class="space-y-4">
    <SectionCard title="当前管理员">
      <dl class="grid gap-3 text-sm sm:grid-cols-3">
        <div class="min-w-0">
          <dt class="text-muted-foreground">身份</dt>
          <dd class="mt-1 wrap-anywhere">{{ owner }}</dd>
        </div>
        <div>
          <dt class="text-muted-foreground">角色</dt>
          <dd class="mt-1">管理员 · 浏览器会话</dd>
        </div>
        <div>
          <dt class="text-muted-foreground">权限</dt>
          <dd class="mt-1">{{ formatAdminActions(FULL_ADMIN_SESSION_PERMISSIONS) }}、本人密钥管理、外部凭据管理</dd>
        </div>
      </dl>
    </SectionCard>

    <SectionCard title="本人 API 密钥" description="用于访问本平台的 REST API 和 MCP。" :padded="false">
      <template #actions>
        <Button type="button" size="sm" variant="outline" :disabled="loading" aria-label="刷新本人密钥" @click="load">
          <RefreshCw class="size-3.5" aria-hidden="true" />刷新
        </Button>
        <Button type="button" size="sm" :disabled="loading || !items" @click="openIssue">
          <KeyRound class="size-3.5" aria-hidden="true" />签发密钥
        </Button>
      </template>
      <p v-if="loading" role="status" class="text-muted-foreground flex items-center gap-2 px-4 py-3 text-sm">
        <LoadingIndicator :active="true" />正在读取本人密钥…
      </p>
      <TableFailureState
        v-if="listError"
        title="本人密钥加载失败"
        :error="extractFetchErrorStatus(listError) === 403 ? { statusCode: 403 } : undefined"
        :compact="!!items"
        :description="items ? '已保留上次加载的密钥。' : '请重新加载本人密钥。'"
        @retry="load"
      />
      <Empty v-if="items && !items.length" class="border-0">
        <EmptyHeader>
          <EmptyTitle>还没有 API 密钥</EmptyTitle>
          <EmptyDescription>为需要访问平台的客户端签发一把密钥。</EmptyDescription>
        </EmptyHeader>
      </Empty>
      <ul v-if="items?.length" aria-label="本人密钥列表" role="list" class="divide-y">
        <li v-for="item in items" :key="item.id" class="grid gap-2 px-4 py-3 text-table sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] sm:items-start sm:gap-4">
          <div class="min-w-0">
            <p class="font-medium wrap-anywhere" :class="!item.enabled && 'text-muted-foreground'">{{ item.name || '未命名密钥' }}</p>
            <p v-if="item.start || item.prefix" class="text-muted-foreground font-mono wrap-anywhere">{{ item.start || item.prefix }}…</p>
            <Badge :variant="keyStatus(item) === '有效' ? 'success' : 'quiet'" class="mt-1">{{ keyStatus(item) }}</Badge>
          </div>
          <dl class="grid min-w-0 grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 wrap-anywhere">
            <dt class="text-muted-foreground">通道</dt><dd>{{ formatApiKeyChannelPreset(item.permissions, item.preset) }}</dd>
            <dt class="text-muted-foreground">动作</dt><dd>{{ formatAdminActions(item.permissions) }}</dd>
            <dt class="text-muted-foreground">有效期</dt><dd>{{ formatApiKeyExpiry(item.expiresAt) }}</dd>
          </dl>
          <Button
            type="button"
            size="sm"
            variant="outline"
            :aria-disabled="!item.enabled || loading"
            :aria-label="`撤销 ${item.name || '未命名密钥'}`"
            class="justify-self-start aria-disabled:pointer-events-none aria-disabled:opacity-50"
            @click="item.enabled && !loading && openRevoke(item, $event)"
          >撤销</Button>
        </li>
      </ul>
    </SectionCard>

    <p role="status" class="sr-only">{{ announcement }}</p>
    <IssueAdminApiKeyDialog v-if="issueOpen" :owner="owner" @issued="onIssue" @close="closeIssue" />
    <ModalDialog
      :open="!!revokeTarget"
      title="撤销 API 密钥"
      :description="`撤销后，使用「${revokeTarget?.name || '未命名密钥'}」的客户端将立即失去访问权限。`"
      :prevent-close="revoking"
      size="sm"
      @update:open="revokeTarget = undefined"
      @close-auto-focus="restoreFocus"
    >
      <div class="space-y-3">
        <dl v-if="revokeTarget" class="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm wrap-anywhere">
          <template v-if="revokeTarget.start || revokeTarget.prefix">
            <dt class="text-muted-foreground">前缀</dt>
            <dd class="font-mono">{{ revokeTarget.start || revokeTarget.prefix }}…</dd>
          </template>
          <dt class="text-muted-foreground">通道</dt>
          <dd>{{ formatApiKeyChannelPreset(revokeTarget.permissions, revokeTarget.preset) }}</dd>
          <dt class="text-muted-foreground">有效期</dt>
          <dd>{{ formatApiKeyExpiry(revokeTarget.expiresAt) }}</dd>
        </dl>
        <p v-if="revokeFailed" role="alert" class="text-destructive text-sm">撤销失败，请重试。</p>
      </div>
      <template #footer>
        <Button type="button" variant="outline" :disabled="revoking" @click="revokeTarget = undefined">取消</Button>
        <Button type="button" variant="destructive" :disabled="revoking" @click="revoke">{{ revoking ? '撤销中…' : revokeFailed ? '重试撤销' : '确认撤销' }}</Button>
      </template>
    </ModalDialog>
  </div>
</template>
