<script setup lang="ts" generic="Field extends string">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { ArrowUp, ArrowDown, Columns3 } from '@lucide/vue'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Checkbox } from './ui/checkbox'
import ModalDialog from './ModalDialog.vue'

const props = defineProps<{
  user: string
  order: Field[]
  hidden: Field[]
  requiredFields?: readonly Field[]
  labels: Record<Field, string>
}>()
const emit = defineEmits<{
  configure: [order: Field[], hidden: Field[]]
  selectUser: [name: string]
  reset: []
}>()
const profileId = useId()
const open = ref(false)
const profile = ref('')
const switching = computed(() => profile.value.trim() !== props.user)
watch(() => [open.value, props.user], () => { profile.value = props.user })

async function move(index: number, delta: number, event: MouseEvent) {
  const button = event.currentTarget as HTMLButtonElement
  const row = button.closest('li')
  const order = [...props.order]
  order.splice(index + delta, 0, ...order.splice(index, 1))
  emit('configure', order, props.hidden)
  await nextTick()
  const target = button.disabled ? row?.querySelector<HTMLButtonElement>('[data-move]:not(:disabled)') : button
  target?.focus()
}
function finish() {
  if (switching.value) emit('selectUser', profile.value)
  open.value = false
}
function toggle(field: Field, checked: boolean) {
  emit('configure', props.order, checked ? props.hidden.filter(item => item !== field) : [...props.hidden, field])
}
</script>

<template>
  <Button type="button" variant="outline" size="sm" aria-label="配置列" title="配置列" @click="open = true"><Columns3 aria-hidden="true" /><span class="sm:hidden">列</span><span class="hidden sm:inline">配置列</span></Button>
  <ModalDialog v-model:open="open" title="配置列" size="sm">
    <form class="mb-3 flex flex-wrap items-center gap-2" @submit.prevent="emit('selectUser', profile)">
      <label class="text-table" :for="profileId">本机使用者</label>
      <Input :id="profileId" v-model="profile" maxlength="80" class="min-w-24 flex-1" />
      <Button type="submit" variant="outline" :disabled="!profile.trim() || profile.trim() === user">切换</Button>
    </form>
    <ul class="divide-y">
      <li v-for="(field, index) in order" :key="field" class="flex items-center gap-2 py-1">
        <label class="flex min-h-9 flex-1 items-center gap-2 text-table">
          <Checkbox :aria-label="labels[field]" :model-value="!hidden.includes(field)" :disabled="switching || requiredFields?.includes(field) || (!hidden.includes(field) && order.length - hidden.length === 1)"
            @update:model-value="toggle(field, $event === true)" />{{ labels[field] }}
        </label>
        <Button variant="ghost" size="icon" class="size-9" data-move :aria-label="`上移${labels[field]}`" :disabled="switching || index === 0" @click="move(index, -1, $event)"><ArrowUp aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon" class="size-9" data-move :aria-label="`下移${labels[field]}`" :disabled="switching || index === order.length - 1" @click="move(index, 1, $event)"><ArrowDown aria-hidden="true" /></Button>
      </li>
    </ul>
    <template #footer>
      <Button variant="outline" :disabled="switching" @click="emit('reset')">恢复默认</Button>
      <Button :disabled="!profile.trim()" @click="finish">{{ switching ? '切换并完成' : '完成' }}</Button>
    </template>
  </ModalDialog>
</template>
