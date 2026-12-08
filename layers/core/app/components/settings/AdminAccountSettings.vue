<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId } from 'vue'
import { AlertTriangle, CheckCircle2, Eye, EyeOff, RefreshCw, UserPlus, X } from '@lucide/vue'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import SectionCard from '#core/app/components/SectionCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import type { AdminAccountCommand, AdminAccountSummary } from '#core/lib/admin-account-contract'
import { extractFetchErrorStatus } from '#core/lib/auth-redirect'

const props = defineProps<{ userId: string }>()
const items = shallowRef<AdminAccountSummary[]>([])
const loading = ref(true)
const loadError = shallowRef<unknown>()
const dialog = shallowRef<{ action: 'create' } | { action: 'disable' | 'restore'; target: AdminAccountSummary }>()
const actions = { create: '开通账号', disable: '停用账号', restore: '恢复账号' }
const actionTitle = computed(() => dialog.value ? actions[dialog.value.action] : '')
const summaryText = computed(() => {
  if (!items.value.length) return '管理本平台实名管理员账号的开通、停用与恢复。'
  const activeCount = items.value.filter(item => !item.banned).length
  const disabledCount = items.value.length - activeCount
  const managerCount = items.value.filter(item => item.accountManager).length
  return `共 ${items.value.length} 位管理员 · 可用 ${activeCount} · 已停用 ${disabledCount} · 指定管理 ${managerCount}`
})
const name = ref('')
const email = ref('')
const password = ref('')
const showPassword = ref(false)
const submitting = ref(false)
const emailError = ref('')
const submitError = ref('')
const uncertain = ref(false)
const notice = shallowRef<{ tone: 'success' | 'warning'; text: string } | null>(null)
const recentId = shallowRef('')
const formId = useId()
const createButton = ref<{ $el: HTMLElement }>()
const cancelButton = ref<{ $el: HTMLElement }>()
let invoker: HTMLElement | undefined
let recentTimer: ReturnType<typeof setTimeout> | undefined

async function load() {
  loading.value = true
  loadError.value = undefined
  try {
    const result = await globalThis.$fetch<{ items: AdminAccountSummary[] }>('/api/settings/admin-accounts', { retry: 0 })
    items.value = result.items
  } catch (error) {
    loadError.value = error
    if ([401, 403].includes(extractFetchErrorStatus(error) ?? 0)) items.value = []
  } finally {
    loading.value = false
  }
}
onMounted(load)
onBeforeUnmount(() => { if (recentTimer) clearTimeout(recentTimer) })

function markRecent(id: string) {
  recentId.value = id
  if (recentTimer) clearTimeout(recentTimer)
  recentTimer = setTimeout(() => { recentId.value = '' }, 2600)
}

function open(event: MouseEvent, target?: AdminAccountSummary) {
  invoker = event.currentTarget as HTMLElement
  emailError.value = ''
  submitError.value = ''
  uncertain.value = false
  name.value = ''
  email.value = ''
  password.value = ''
  showPassword.value = false
  dialog.value = target ? { action: target.banned ? 'restore' : 'disable', target } : { action: 'create' }
}

function onDialogOpenFocus(event: Event) {
  event.preventDefault()
  void nextTick(() => {
    if (dialog.value?.action === 'create') {
      document.getElementById(`${formId}-name`)?.focus()
    } else {
      cancelButton.value?.$el?.focus()
    }
  })
}

function onDialogCloseFocus(event: Event) {
  event.preventDefault()
  void nextTick(() => (invoker?.isConnected ? invoker : createButton.value?.$el)?.focus())
}

function close() {
  if (submitting.value) return
  dialog.value = undefined
  password.value = ''
  showPassword.value = false
  if (uncertain.value) void load()
}

async function submit() {
  const current = dialog.value
  if (!current || submitting.value || uncertain.value) return
  const command: AdminAccountCommand = current.action === 'create'
    ? { action: 'create', name: name.value, email: email.value, password: password.value }
    : { action: current.action, id: current.target.id }
  const targetName = current.action === 'create' ? name.value.trim() : current.target.name
  const targetEmail = current.action === 'create' ? email.value.trim().toLowerCase() : current.target.email

  submitting.value = true
  emailError.value = ''
  submitError.value = ''
  try {
    const result = await globalThis.$fetch<{ id: string; auditRecorded: boolean }>('/api/settings/admin-accounts', {
      method: 'POST', body: command, retry: 0,
    })
    if (result.auditRecorded) {
      const successText = current.action === 'create'
        ? `已为「${targetName}」（${targetEmail}）开通管理员账号。`
        : current.action === 'disable'
          ? `已停用「${targetName}」，旧会话与 API 密钥已撤销。`
          : `已恢复「${targetName}」，该管理员须重新登录。`
      notice.value = { tone: 'success', text: successText }
    } else {
      notice.value = {
        tone: 'warning',
        text: `${actions[current.action]}（${targetName}）已生效，但日志写入未获确认，请联系运维核查日志存储。`,
      }
    }
    submitting.value = false
    close()
    await load()
    if (result.id) markRecent(result.id)
  } catch (error) {
    const code = (error as { data?: { error?: { code?: string } } }).data?.error?.code
    switch (code) {
      case 'admin_email_exists':
        emailError.value = '该邮箱已被使用，请更换其他登录邮箱。'
        void nextTick(() => document.getElementById(`${formId}-email`)?.focus())
        break
      case 'invalid_account_input': submitError.value = '请检查姓名、邮箱和密码（8–128 字符）。'; break
      case 'account_management_required': submitError.value = '当前账号无权办理账号管理。'; uncertain.value = true; break
      case 'last_login_capable_manager': submitError.value = '必须保留至少一位可登录的指定管理员。'; break
      case 'admin_self_change': submitError.value = '不能变更本人的账号状态。'; break
      case 'admin_state_changed':
      case 'admin_not_found':
        submitError.value = '账号状态已变化。关闭窗口后会刷新列表。'; uncertain.value = true; break
      default: submitError.value = '未能确认操作结果。关闭窗口后会刷新列表。'; uncertain.value = true
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <SectionCard title="管理员账号" :description="summaryText" :padded="false">
    <template #actions>
      <Button type="button" variant="outline" size="sm" :disabled="loading" aria-label="刷新账号" @click="load">
        <RefreshCw class="size-3.5" aria-hidden="true" />刷新
      </Button>
      <Button ref="createButton" type="button" size="sm" :disabled="loading || !items.length" @click="open($event)">
        <UserPlus class="size-3.5" aria-hidden="true" />开通账号
      </Button>
    </template>

    <div
      v-if="notice"
      :role="notice.tone === 'warning' ? 'alert' : 'status'"
      class="flex items-start justify-between gap-3 border-b px-4 py-2.5 text-sm"
      :class="notice.tone === 'warning'
        ? 'border-warning-border bg-warning-bg text-warning'
        : 'border-success-border bg-success-bg text-success'"
    >
      <div class="flex min-w-0 items-start gap-2">
        <AlertTriangle v-if="notice.tone === 'warning'" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <CheckCircle2 v-else class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span class="min-w-0 wrap-anywhere">{{ notice.text }}</span>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        class="-my-1 -mr-1.5 size-7 shrink-0 text-current hover:bg-transparent hover:opacity-80"
        aria-label="关闭提示"
        @click="notice = null"
      >
        <X class="size-3.5" aria-hidden="true" />
      </Button>
    </div>

    <TableLoadingStatus :loading="loading" kind="admin-accounts" label="正在读取管理员账号…" />
    <TableFailureState v-if="loadError" title="管理员账号读取失败" :error="loadError" :compact="items.length > 0" @retry="load" />

    <!-- Desktop table -->
    <div v-if="items.length" class="data-table-scroll hidden overflow-x-auto sm:block">
      <Table aria-label="管理员账号">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">管理员账号</TableHead>
            <TableHead scope="col" class="w-28">账号状态</TableHead>
            <TableHead scope="col" class="w-36">账号管理资格</TableHead>
            <TableHead scope="col" class="w-64">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow
            v-for="item in items"
            :key="item.id"
            class="transition-colors duration-(--duration-mid) ease-snap motion-reduce:transition-none"
            :class="item.id === recentId && 'bg-accent/60'"
          >
            <TableCell class="min-w-48 whitespace-normal">
              <div class="flex flex-wrap items-center gap-1.5 font-medium" :class="item.banned && 'text-muted-foreground'">
                <span>{{ item.name }}</span>
                <Badge v-if="item.id === props.userId" variant="secondary">本人</Badge>
              </div>
              <div class="text-muted-foreground mt-0.5 text-xs wrap-anywhere">{{ item.email }}</div>
            </TableCell>
            <TableCell>
              <Badge :variant="item.banned ? 'quiet' : 'success'">{{ item.banned ? '已停用' : '可用' }}</Badge>
            </TableCell>
            <TableCell>
              <Badge v-if="item.accountManager" variant="info">运维已指定</Badge>
              <span v-else class="text-muted-foreground">普通管理员</span>
            </TableCell>
            <TableCell>
              <div class="flex items-center gap-3">
                <NuxtLink
                  class="text-primary rounded-sm py-1 text-table underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  :aria-label="`查看以 ${item.name} 为目标的日志`"
                  :to="{ path: '/logs', query: { source: 'auth', resourceId: item.id } }"
                >目标日志</NuxtLink>
                <NuxtLink
                  class="text-primary rounded-sm py-1 text-table underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  :aria-label="`查看 ${item.name} 的操作日志`"
                  :to="{ path: '/logs', query: { source: 'auth', actorId: item.id } }"
                >操作日志</NuxtLink>
                <Button
                  v-if="item.id !== props.userId"
                  type="button"
                  size="sm"
                  variant="outline"
                  class="ml-auto"
                  :class="!item.banned && 'hover:border-destructive-border hover:bg-destructive-bg hover:text-destructive'"
                  :aria-label="`${item.banned ? '恢复' : '停用'} ${item.name}`"
                  @click="open($event, item)"
                >{{ item.banned ? '恢复' : '停用' }}</Button>
              </div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>

    <!-- Narrow screen card list (DESIGN.md §2.8) -->
    <ul v-if="items.length" role="list" aria-label="管理员账号" class="divide-y sm:hidden">
      <li
        v-for="item in items"
        :key="item.id"
        class="space-y-2.5 px-4 py-3.5 transition-colors duration-(--duration-mid) ease-snap motion-reduce:transition-none"
        :class="item.id === recentId && 'bg-accent/60'"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5 text-sm font-medium" :class="item.banned && 'text-muted-foreground'">
              <span>{{ item.name }}</span>
              <Badge v-if="item.id === props.userId" variant="secondary">本人</Badge>
            </div>
            <p class="text-muted-foreground mt-0.5 text-xs wrap-anywhere">{{ item.email }}</p>
          </div>
          <Badge :variant="item.banned ? 'quiet' : 'success'">{{ item.banned ? '已停用' : '可用' }}</Badge>
        </div>
        <div>
          <Badge v-if="item.accountManager" variant="info">运维已指定</Badge>
          <span v-else class="text-muted-foreground text-xs">普通管理员</span>
        </div>
        <div class="border-border-secondary/70 flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
          <div class="flex items-center gap-4">
            <NuxtLink
              class="text-primary inline-flex min-h-8 items-center rounded-sm text-table underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              :aria-label="`查看以 ${item.name} 为目标的日志`"
              :to="{ path: '/logs', query: { source: 'auth', resourceId: item.id } }"
            >目标日志</NuxtLink>
            <NuxtLink
              class="text-primary inline-flex min-h-8 items-center rounded-sm text-table underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              :aria-label="`查看 ${item.name} 的操作日志`"
              :to="{ path: '/logs', query: { source: 'auth', actorId: item.id } }"
            >操作日志</NuxtLink>
          </div>
          <Button
            v-if="item.id !== props.userId"
            type="button"
            size="sm"
            variant="outline"
            :class="!item.banned && 'hover:border-destructive-border hover:bg-destructive-bg hover:text-destructive'"
            :aria-label="`${item.banned ? '恢复' : '停用'} ${item.name}`"
            @click="open($event, item)"
          >{{ item.banned ? '恢复' : '停用' }}</Button>
        </div>
      </li>
    </ul>
  </SectionCard>

  <ModalDialog
    v-if="dialog"
    :open="true"
    :title="actionTitle"
    size="sm"
    :prevent-close="submitting"
    :description="dialog.action === 'create' ? '为他人开通独立实名管理员账号，默认授予普通管理员权限。' : `请核对目标账号信息后确认${dialog.action === 'disable' ? '停用' : '恢复'}。`"
    @update:open="close"
    @open-auto-focus="onDialogOpenFocus"
    @close-auto-focus="onDialogCloseFocus"
  >
    <form :id="formId" @submit.prevent="submit">
      <FieldGroup v-if="dialog.action === 'create'" class="gap-4">
        <Field>
          <FieldLabel :for="`${formId}-name`">实名姓名</FieldLabel>
          <Input
            :id="`${formId}-name`"
            v-model="name"
            required
            maxlength="100"
            placeholder="如：张明"
            :disabled="submitting"
          />
        </Field>
        <Field>
          <FieldLabel :for="`${formId}-email`">登录邮箱</FieldLabel>
          <Input
            :id="`${formId}-email`"
            v-model="email"
            required
            type="email"
            maxlength="254"
            autocomplete="off"
            placeholder="name@example.com"
            :aria-invalid="!!emailError"
            :disabled="submitting"
            @input="emailError = ''"
          />
          <FieldError v-if="emailError" role="alert">{{ emailError }}</FieldError>
        </Field>
        <Field>
          <FieldLabel :for="`${formId}-password`">初始密码（8–128 字符）</FieldLabel>
          <div class="relative">
            <Input
              :id="`${formId}-password`"
              v-model="password"
              required
              :type="showPassword ? 'text' : 'password'"
              minlength="8"
              maxlength="128"
              autocomplete="new-password"
              placeholder="请输入 8–128 位初始密码"
              class="pr-10"
              :disabled="submitting"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground hover:text-foreground absolute top-1/2 right-1 size-7 -translate-y-1/2"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              :disabled="submitting"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" class="size-4" aria-hidden="true" />
              <Eye v-else class="size-4" aria-hidden="true" />
            </Button>
          </div>
        </Field>
      </FieldGroup>

      <div v-else class="space-y-3">
        <dl class="bg-surface-sunken/60 border-border-secondary grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-lg border px-3.5 py-2.5 text-sm wrap-anywhere">
          <dt class="text-muted-foreground">管理员</dt>
          <dd class="font-medium">{{ dialog.target.name }}</dd>
          <dt class="text-muted-foreground">邮箱</dt>
          <dd>{{ dialog.target.email }}</dd>
          <dt class="text-muted-foreground">管理资格</dt>
          <dd>{{ dialog.target.accountManager ? '运维已指定' : '普通管理员' }}</dd>
        </dl>
        <p class="text-sm leading-relaxed">
          <template v-if="dialog.action === 'disable'">
            停用后将立即撤销该账号的旧会话和 API 密钥，其名下未执行的排队任务也将被阻止。
            <template v-if="dialog.target.accountManager">其运维指定资格保留，但停用期间不计入可登录指定管理员。</template>
          </template>
          <template v-else>
            恢复后该管理员须重新登录，旧会话和 API 密钥继续失效。
          </template>
        </p>
      </div>

      <FieldError v-if="submitError" class="mt-3" role="alert">{{ submitError }}</FieldError>
    </form>

    <template #footer>
      <Button ref="cancelButton" type="button" variant="outline" :disabled="submitting" @click="close">
        {{ uncertain ? '关闭并刷新' : '取消' }}
      </Button>
      <Button
        type="submit"
        :variant="dialog.action === 'disable' ? 'destructive' : 'default'"
        :form="formId"
        :disabled="submitting || uncertain"
      >
        {{ submitting ? '提交中…' : actionTitle }}
      </Button>
    </template>
  </ModalDialog>
</template>
