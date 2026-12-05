<script setup lang="ts">
import { GripVertical } from '@lucide/vue'
import { ReorderItem, useDragControls } from 'motion-v'
import { Button } from './ui/button'

defineProps<{ field: string; label: string; disabled: boolean }>()
const emit = defineEmits<{ dragStart: []; dragEnd: [] }>()
const controls = useDragControls()
</script>

<template>
  <ReorderItem :value="field" :drag-controls="controls" :drag-listener="false"
    class="relative min-w-0 rounded-md border bg-card p-3" @drag-start="emit('dragStart')" @drag-end="emit('dragEnd')">
    <div class="mb-2 flex items-center gap-1">
      <Button type="button" variant="ghost" size="icon-sm" class="touch-none cursor-grab active:cursor-grabbing"
        :aria-label="'拖动调整' + label + '排序优先级'" :disabled="disabled" @pointerdown="controls.start($event)">
        <GripVertical aria-hidden="true" />
      </Button>
      <slot name="actions" />
    </div>
    <slot />
  </ReorderItem>
</template>
