<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { AlertCircle, RefreshCw } from '@lucide/vue'
import { Alert, AlertDescription } from '#core/app/components/ui/alert'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import { Checkbox } from '#core/app/components/ui/checkbox'
import { Field, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { Label } from '#core/app/components/ui/label'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import { describeFetchError } from '../../../lib/file-content-status'

const open = defineModel<boolean>('open', { default: false })
const props = withDefaults(defineProps<{
  fileId?: number
  filename: string
  relPath: string
  referenceCount?: number
  pending?: boolean
  failure?: string
}>(), { referenceCount: 0, pending: false, failure: '' })
const dialogOpen = computed({ get: () => open.value, set: value => { if (!busy.value) open.value = value } })
const emit = defineEmits<{ confirm: [deleteDisk: boolean]; changed: []; closeAutoFocus: [event: Event] }>()
type Physical = { intent: { id: string; fileId: number; relPath: string; state: 'pending' | 'quarantined' | 'recovering' | 'recovered' } }
type Envelope = { expectedRevision: number; idempotencyKey: string; basis: string; intentId?: string }
type Command = { fileId: number; action: 'quarantine' | 'recover'; body: Envelope }
const deleteDisk = ref(false)
const lookupId = ref('')
const basis = ref('')
const busy = ref(false)
const reading = ref(false)
const error = ref('')
const physical = ref<Physical | null>(null)
const revision = ref<number | null>(null)
const latestReferenceCount = ref<number>()
const referenceCount = computed(() => latestReferenceCount.value ?? props.referenceCount)
const ready = ref(false)
// Retain immutable commands across closing/reopening and failed reads.
const commands = new Map<string, Command>()
const command = ref<Command | null>(null)
let sequence = 0
const id = computed(() => props.fileId ?? Number(lookupId.value))
const locked = computed(() => busy.value || props.pending || reading.value)
const stateText = computed(() => physical.value ? ({ pending: '隔离待处理', quarantined: '已隔离', recovering: '恢复待处理', recovered: '已恢复' })[physical.value.intent.state] : '')
const stateBadgeVariant = computed<'warning' | 'success'>(() =>
  physical.value?.intent.state === 'recovered' ? 'success' : 'warning',
)
const canRecover = computed(() => physical.value && ['pending', 'quarantined'].includes(physical.value.intent.state))
const canQuarantine = computed(() => !physical.value || physical.value.intent.state === 'recovered')
const valid = computed(() => ready.value && revision.value !== null && !!basis.value.trim())
const requestKey = (action: string) => `${id.value}:${action}`

async function readLatest() {
  if (busy.value || !Number.isSafeInteger(id.value) || id.value <= 0) return
  const turn = ++sequence, target = id.value
  reading.value = true; ready.value = false; error.value = ''
  try {
    const maintenance = await $fetch<{ revision: number; file?: { referenceCount?: number } }>(`/api/files/${target}/maintenance`)
    let latest: Physical | null = null
    try { latest = await $fetch<Physical>(`/api/files/${target}/physical-recovery`) }
    catch (cause) {
      if ((cause as { statusCode?: number; status?: number }).statusCode !== 404 && (cause as { status?: number }).status !== 404) throw cause
    }
    if (turn !== sequence || target !== id.value || !open.value) return
    revision.value = maintenance.revision
    latestReferenceCount.value = maintenance.file?.referenceCount
    physical.value = latest
    ready.value = true
    command.value = commands.get(`${target}:recover`) ?? commands.get(`${target}:quarantine`) ?? null
  } catch (cause) {
    if (turn === sequence) error.value = `状态读取失败：${describeFetchError(cause)}。保留上次结果，请重新读取。`
  } finally { if (turn === sequence) reading.value = false }
}
watch([open, id], () => {
  ++sequence; ready.value = false; reading.value = false; busy.value = false; physical.value = null; revision.value = null; error.value = ''
  latestReferenceCount.value = undefined
  command.value = commands.get(requestKey('recover')) ?? commands.get(requestKey('quarantine')) ?? null
  if (open.value) { deleteDisk.value = false; void readLatest() }
}, { immediate: true })

async function execute(action: 'quarantine' | 'recover', retry = false) {
  if (locked.value || (!retry && !valid.value)) return
  if (!retry) {
    if (action === 'recover' && !canRecover.value) return
    if (action === 'quarantine' && (!canQuarantine.value || referenceCount.value > 0)) return
    command.value = { fileId: id.value, action, body: { expectedRevision: revision.value!, idempotencyKey: crypto.randomUUID(), basis: basis.value.trim(), ...(action === 'recover' ? { intentId: physical.value!.intent.id } : {}) } }
    commands.set(requestKey(action), command.value)
  }
  const held = command.value
  if (!held || held.fileId !== id.value) return
  const target = held.fileId, turn = ++sequence
  const current = () => turn === sequence && target === id.value && open.value
  busy.value = true; error.value = ''
  let failure = ''
  try {
    await $fetch(`/api/files/${target}${held.action === 'recover' ? '/physical-recovery' : ''}`, {
      method: held.action === 'recover' ? 'POST' : 'DELETE',
      ...(held.action === 'quarantine' ? { query: { deleteDisk: '1' } } : {}),
      body: { ...held.body },
    })
    commands.delete(`${target}:${held.action}`)
    if (held.action === 'recover') commands.delete(`${target}:quarantine`)
    if (current()) { command.value = null; emit('changed') }
  } catch (cause) {
    failure = `操作结果尚未确认：${describeFetchError(cause)}。文件可能已移动；数据库失败不会自动还原字节。请读取状态或重试原请求。`
    if (current()) error.value = failure
  } finally { if (current()) busy.value = false }
  if (!current()) return
  const refreshTurn = sequence + 1
  await readLatest()
  if (refreshTurn !== sequence || target !== id.value || !open.value) return
  if (failure) error.value = failure + (error.value ? ` ${error.value}` : '')
  // readLatest must not discard the exact request after an uncertain response.
  command.value = commands.get(`${target}:${held.action}`) ?? command.value
}
</script>

<template>
  <ModalDialog
    v-model:open="dialogOpen"
    title="移出与恢复文件"
    :description="filename || '按原文件编号读取隔离状态并恢复同一文件。'"
    size="sm"
    :prevent-close="busy"
    body-class="flex flex-col gap-3.5"
    footer-class="flex-wrap"
    @close-auto-focus="emit('closeAutoFocus', $event)"
  >
    <Field v-if="!fileId" class="gap-1.5">
      <FieldLabel for="recovery-file">原文件编号</FieldLabel>
      <Input id="recovery-file" v-model="lookupId" :disabled="locked" inputmode="numeric" placeholder="请输入数字编号" />
    </Field>

    <p class="text-muted-foreground text-table leading-5">移出文件库会保留原文件。隔离会移走原路径上的文件，可申请恢复。</p>

    <div class="bg-surface-sunken border-border-secondary flex flex-col gap-2 rounded-md border px-3 py-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="text-muted-foreground text-xs font-medium">文件路径与状态</span>
          <Badge v-if="stateText" role="status" :variant="stateBadgeVariant">{{ stateText }}</Badge>
        </div>
        <Button type="button" variant="outline" size="sm" class="bg-card shadow-none" :disabled="locked" @click="readLatest">
          <RefreshCw class="size-3.5" :class="reading ? 'animate-spin motion-reduce:animate-none' : ''" aria-hidden="true" />
          {{ reading ? '读取中…' : '读取最新状态' }}
        </Button>
      </div>
      <p class="text-foreground font-mono text-xs leading-5 break-all">{{ physical?.intent.relPath || relPath || '—' }}</p>
    </div>

    <Alert v-if="referenceCount > 0" role="status" class="border-warning-border bg-warning-bg text-warning">
      <AlertCircle class="size-4" aria-hidden="true" />
      <AlertDescription class="text-warning">文件仍在使用，不能隔离。仅移出文件库会保留原文件。</AlertDescription>
    </Alert>

    <Alert
      v-if="physical?.intent.state === 'pending' || physical?.intent.state === 'recovering'"
      role="status"
      class="border-warning-border bg-warning-bg text-warning"
    >
      <AlertCircle class="size-4" aria-hidden="true" />
      <AlertDescription class="text-warning">操作尚未完成，不能推断原路径可用。可重试保留的原请求；恢复待处理若没有原请求，请由原操作端继续处理。</AlertDescription>
    </Alert>

    <div v-if="fileId && canQuarantine" class="flex items-start gap-2.5 pt-0.5">
      <Checkbox
        id="delete-disk"
        class="mt-0.5"
        :model-value="deleteDisk"
        :disabled="locked || !!command || referenceCount > 0"
        @update:model-value="v => deleteDisk = v === true"
      />
      <Label
        for="delete-disk"
        class="leading-5 font-normal"
        :class="locked || !!command || referenceCount > 0 ? 'text-muted-foreground cursor-not-allowed' : 'cursor-pointer'"
      >同时隔离磁盘文件（可显式申请恢复）</Label>
    </div>

    <Field v-if="deleteDisk || physical || command" class="gap-1.5">
      <FieldLabel for="physical-basis">操作依据</FieldLabel>
      <Input id="physical-basis" v-model="basis" :disabled="locked || !!command" maxlength="2000" placeholder="请填写隔离或恢复依据" />
      <p class="text-muted-foreground text-xs leading-5">失败后保留原请求，重试不会新建操作。</p>
    </Field>

    <Alert v-if="error || failure" variant="destructive" role="alert" class="border-destructive-border bg-destructive-bg">
      <AlertCircle class="size-4" aria-hidden="true" />
      <AlertDescription>{{ error || failure }}</AlertDescription>
    </Alert>

    <template #footer>
      <Button type="button" variant="outline" :disabled="locked" @click="open = false">关闭</Button>
      <Button v-if="fileId && !deleteDisk && canQuarantine && !command" type="button" :disabled="locked" @click="emit('confirm', false)">移出文件库</Button>
      <Button v-if="deleteDisk && canQuarantine && !command" type="button" variant="destructive" :disabled="locked || !valid || referenceCount > 0" @click="execute('quarantine')">确认移出并隔离</Button>
      <Button v-if="canRecover && command?.action !== 'recover'" type="button" :disabled="locked || !valid" @click="execute('recover')">确认恢复原文件</Button>
      <Button v-if="command" type="button" :disabled="locked" @click="execute(command.action, true)">重试原请求</Button>
    </template>
  </ModalDialog>
</template>
