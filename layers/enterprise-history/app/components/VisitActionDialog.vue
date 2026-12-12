<script setup lang="ts">
import { computed, ref } from 'vue'
import ModalDialog from '#core/app/components/ModalDialog.vue'
import MultiSelectFilter from '#core/app/components/MultiSelectFilter.vue'
import { Button } from '#core/app/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '#core/app/components/ui/field'
import { Textarea } from '#core/app/components/ui/textarea'
import { actionLabels, serviceItems, type UpdateAction } from '../../lib/visit-flow'

const props = defineProps<{
  target: { action: 'submit'; enterpriseId: number; visitId: number; receivers: { id: string; name: string }[] }
    | { action: UpdateAction; id: string; version: number }
  description: string
}>()
const emit = defineEmits<{ close: []; saved: [ids: string[]] }>()
const batchId = crypto.randomUUID()
const items = ref<string[]>([])
const people = ref<string[]>([])
const note = ref('')
const busy = ref(false)
const error = ref('')
const uncertain = ref(false)
const title = computed(() => actionLabels[props.target.action])
const prompts = { submit: '需要协助的事项', approve: '办理结果', return: '退回理由', resubmit: '补正说明', cancel: '取消理由' }
const options = serviceItems.map(value => ({ value, label: value }))
const ready = computed(() => note.value.trim() && (props.target.action !== 'submit' || (items.value.length && people.value.length)))
async function save() {
  if (busy.value || !ready.value) return
  busy.value = true
  error.value = ''
  const target = props.target
  const command = target.action === 'submit'
    ? { action: target.action, visitId: target.visitId, enterpriseId: target.enterpriseId, receivers: people.value, items: items.value, batchId }
    : target
  try {
    const result = await $fetch<{ ids: string[] }>('/api/visit-transfers', { method: 'POST', body: { ...command, note: note.value.trim() }, retry: 0 })
    emit('saved', result.ids)
  } catch (cause) {
    const status = (cause as { statusCode?: number }).statusCode
    uncertain.value = !status || status >= 500
    error.value = status === 409 ? '单据或归属已变化，请关闭后刷新核对。'
      : status === 403 ? '当前无权办理，或试点已暂停。'
        : status === 401 ? '登录已失效，请重新登录。'
          : uncertain.value ? '提交结果未确认，请重试原请求或刷新核对。' : '请检查填写内容后重试。'
  } finally { busy.value = false }
}
</script>
<template>
  <ModalDialog :open="true" :title="title" :description="description" :prevent-close="busy" @update:open="open => !open && emit('close')">
    <FieldGroup>
      <template v-if="target.action === 'submit'">
        <Field>
          <FieldLabel>服务事项</FieldLabel>
          <MultiSelectFilter v-model="items" :options="options" placeholder="选择服务事项" summary-prefix="服务事项" :disabled="busy || uncertain" />
          <p v-if="items.length" class="text-sm">{{ items.join('、') }}</p>
        </Field>
        <Field>
          <FieldLabel>接收人</FieldLabel>
          <MultiSelectFilter v-model="people" :options="target.receivers.map(r => ({ value: r.id, label: r.name }))"
            placeholder="选择接收人" summary-prefix="接收人" :disabled="busy || uncertain" />
          <p v-if="people.length" class="text-sm">将分别发给 {{ target.receivers.filter(r => people.includes(r.id)).map(r => r.name).join('、') }}</p>
        </Field>
      </template>
      <Field>
        <FieldLabel for="visit-note">{{ prompts[target.action] }}</FieldLabel>
        <Textarea id="visit-note" v-model="note" :disabled="busy || uncertain" :maxlength="2000" required />
        <p v-if="error" role="alert" class="text-sm text-destructive">{{ error }}</p>
      </Field>
    </FieldGroup>
    <template #footer>
      <Button variant="outline" :disabled="busy" @click="emit('close')">取消</Button>
      <Button :disabled="busy || !ready" @click="save">{{ busy ? '提交中…' : error ? '重试' : '确认' + title }}</Button>
    </template>
  </ModalDialog>
</template>
