<script setup lang="ts" generic="Field extends string">
import { ref, useId, watch } from 'vue'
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
watch(() => [open.value, props.user], () => { profile.value = props.user })

function move(index: number, delta: number) {
  const order = [...props.order]
  order.splice(index + delta, 0, ...order.splice(index, 1))
  emit('configure', order, props.hidden)
}
function toggle(field: Field, checked: boolean) {
  emit('configure', props.order, checked ? props.hidden.filter(item => item !== field) : [...props.hidden, field])
}
</script>

<template>
  <Button type="button" variant="outline" size="sm" @click="open = true"><Columns3 aria-hidden="true" />配置列</Button>
  <ModalDialog v-model:open="open" title="配置列" size="sm">
    <form class="mb-3 flex flex-wrap items-center gap-2" @submit.prevent="emit('selectUser', profile)">
      <label class="text-table" :for="profileId">本机使用者</label>
      <Input :id="profileId" v-model="profile" maxlength="80" class="min-w-24 flex-1" />
      <Button type="submit" variant="outline" :disabled="!profile.trim() || profile.trim() === user">切换</Button>
    </form>
    <ul class="divide-y">
      <li v-for="(field, index) in order" :key="field" class="flex items-center gap-2 py-1">
        <label class="flex flex-1 items-center gap-2 text-table">
          <Checkbox :aria-label="labels[field]" :model-value="!hidden.includes(field)" :disabled="requiredFields?.includes(field) || (!hidden.includes(field) && order.length - hidden.length === 1)"
            @update:model-value="toggle(field, $event === true)" />{{ labels[field] }}
        </label>
        <Button variant="ghost" size="icon-sm" :aria-label="`上移${labels[field]}`" :disabled="index === 0" @click="move(index, -1)"><ArrowUp /></Button>
        <Button variant="ghost" size="icon-sm" :aria-label="`下移${labels[field]}`" :disabled="index === order.length - 1" @click="move(index, 1)"><ArrowDown /></Button>
      </li>
    </ul>
    <template #footer>
      <Button variant="outline" @click="emit('reset')">恢复默认</Button>
      <Button @click="open = false">完成</Button>
    </template>
  </ModalDialog>
</template>
