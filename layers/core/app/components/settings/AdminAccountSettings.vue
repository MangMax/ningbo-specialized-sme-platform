<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, useId } from 'vue'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldError, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TableToolbar from '#core/app/components/TableToolbar.vue'
import type { AdminAccountCommand, AdminAccountSummary } from '#core/lib/admin-account-contract'
import { extractFetchErrorStatus } from '#core/lib/auth-redirect'

const props = defineProps<{ userId: string }>()
const items = shallowRef<AdminAccountSummary[]>([])
const loading = ref(true)
const loadError = shallowRef<unknown>()
const dialog = shallowRef<{ action: 'create' } | { action: 'disable' | 'restore'; target: AdminAccountSummary }>()
const actions = { create: '开通账号', disable: '停用账号', restore: '恢复账号' }
const actionTitle = computed(() => dialog.value ? actions[dialog.value.action] : '')
const name = ref('')
const email = ref('')
const password = ref('')
const submitting = ref(false)
const submitError = ref('')
const uncertain = ref(false)
const notice = ref('')
const formId = useId()
const createButton = ref<{ $el: HTMLElement }>()
let invoker: HTMLElement | undefined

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

function open(event: MouseEvent, target?: AdminAccountSummary) {
  invoker = event.currentTarget as HTMLElement
  submitError.value = ''
  uncertain.value = false
  name.value = ''
  email.value = ''
  password.value = ''
  dialog.value = target ? { action: target.banned ? 'restore' : 'disable', target } : { action: 'create' }
}

function close() {
  if (submitting.value) return
  dialog.value = undefined
  password.value = ''
  if (uncertain.value) void load()
  void nextTick(() => (invoker?.isConnected ? invoker : createButton.value?.$el)?.focus())
}

async function submit() {
  const current = dialog.value
  if (!current || submitting.value || uncertain.value) return
  const command: AdminAccountCommand = current.action === 'create'
    ? { action: 'create', name: name.value, email: email.value, password: password.value }
    : { action: current.action, id: current.target.id }

  submitting.value = true
  submitError.value = ''
  try {
    const result = await globalThis.$fetch<{ id: string; auditRecorded: boolean }>('/api/settings/admin-accounts', {
      method: 'POST', body: command, retry: 0,
    })
    notice.value = actions[current.action] + (result.auditRecorded ? '成功。' : '已生效，日志写入未获确认。')
    submitting.value = false
    close()
    await load()
  } catch (error) {
    const code = (error as { data?: { error?: { code?: string } } }).data?.error?.code
    switch (code) {
      case 'admin_email_exists': submitError.value = '该邮箱已被使用。'; break
      case 'invalid_account_input': submitError.value = '请检查姓名、邮箱和密码。'; break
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
  <DataTableCard :body-busy="loading">
    <template #toolbar>
      <TableToolbar>
        <template #actions>
          <Button variant="outline" size="sm" :disabled="loading" @click="load">刷新账号</Button>
          <Button ref="createButton" size="sm" :disabled="!items.length" @click="open($event)">开通账号</Button>
        </template>
      </TableToolbar>
    </template>
    <p v-if="notice" class="px-4 py-2 text-sm" role="status">{{ notice }}</p>
    <TableLoadingStatus :loading="loading" kind="admin-accounts" label="正在读取管理员账号…" />
    <TableFailureState v-if="loadError" title="管理员账号读取失败" :error="loadError" :compact="items.length > 0" @retry="load" />
    <div v-if="items.length" class="data-table-scroll overflow-x-auto">
      <Table aria-label="管理员账号">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">管理员账号</TableHead>
            <TableHead scope="col" class="hidden sm:table-cell">账号状态</TableHead>
            <TableHead scope="col" class="hidden sm:table-cell">账号管理资格</TableHead>
            <TableHead scope="col">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="item in items" :key="item.id">
            <TableCell class="min-w-32 whitespace-normal">
              <div class="font-medium">{{ item.name }}<span v-if="item.id === props.userId" class="text-muted-foreground">（本人）</span></div>
              <div class="text-muted-foreground text-xs wrap-anywhere">{{ item.email }}</div>
              <div class="mt-1 text-xs sm:hidden">{{ item.banned ? '已停用' : '可用' }} · {{ item.accountManager ? '运维已指定' : '普通管理员' }}</div>
            </TableCell>
            <TableCell class="hidden sm:table-cell">
              <Badge variant="outline">{{ item.banned ? '已停用' : '可用' }}</Badge>
            </TableCell>
            <TableCell class="hidden sm:table-cell">{{ item.accountManager ? '运维已指定' : '普通管理员' }}</TableCell>
            <TableCell>
              <div class="flex flex-wrap items-center gap-1">
                <Button
                  v-if="item.id !== props.userId"
                  size="sm" variant="outline" :aria-label="`${item.banned ? '恢复' : '停用'} ${item.name}`"
                  @click="open($event, item)"
                >{{ item.banned ? '恢复' : '停用' }}</Button>
                <NuxtLink class="text-primary px-2 py-1 text-sm underline-offset-4 hover:underline"
                  :aria-label="`查看以 ${item.name} 为目标的日志`"
                  :to="{ path: '/logs', query: { source: 'auth', resourceId: item.id } }">目标日志</NuxtLink>
                <NuxtLink class="text-primary px-2 py-1 text-sm underline-offset-4 hover:underline"
                  :aria-label="`查看 ${item.name} 的操作日志`"
                  :to="{ path: '/logs', query: { source: 'auth', actorId: item.id } }">操作日志</NuxtLink>
              </div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  </DataTableCard>

  <ModalDialog
    v-if="dialog" :open="true" :title="actionTitle" size="sm" :prevent-close="submitting"
    :description="dialog.action === 'create' ? '为他人开通独立实名管理员账号。' : `${dialog.target.name} · ${dialog.target.email}`"
    @update:open="close"
  >
    <form :id="formId" @submit.prevent="submit">
      <FieldGroup v-if="dialog.action === 'create'" class="gap-4">
        <Field>
          <FieldLabel :for="`${formId}-name`">实名姓名</FieldLabel>
          <Input :id="`${formId}-name`" v-model="name" required maxlength="100" :disabled="submitting" />
        </Field>
        <Field>
          <FieldLabel :for="`${formId}-email`">登录邮箱</FieldLabel>
          <Input :id="`${formId}-email`" v-model="email" required type="email" maxlength="254" autocomplete="off" :disabled="submitting" />
        </Field>
        <Field>
          <FieldLabel :for="`${formId}-password`">初始密码（8–128 字符）</FieldLabel>
          <Input :id="`${formId}-password`" v-model="password" required type="password" minlength="8" maxlength="128"
            autocomplete="new-password" :disabled="submitting" />
        </Field>
      </FieldGroup>
      <p v-else class="text-sm">
        {{ dialog.action === 'disable' ? '停用将立即撤销该账号的旧会话和 API 密钥。' : '恢复后该管理员须重新登录。旧会话和 API 密钥继续失效。' }}
      </p>
      <FieldError v-if="submitError" class="mt-3" role="alert">{{ submitError }}</FieldError>
    </form>
    <template #footer>
      <Button type="button" variant="outline" :disabled="submitting" @click="close">{{ uncertain ? '关闭并刷新' : '取消' }}</Button>
      <Button type="submit" :variant="dialog.action === 'disable' ? 'destructive' : 'default'" :form="formId" :disabled="submitting || uncertain">
        {{ submitting ? '提交中…' : actionTitle }}
      </Button>
    </template>
  </ModalDialog>
</template>
