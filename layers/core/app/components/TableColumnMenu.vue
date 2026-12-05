<script setup lang="ts">
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ListFilter, PanelLeft, X } from '@lucide/vue'
import { Button } from './ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from './ui/dropdown-menu'

defineProps<{ label: string; direction?: 'asc' | 'desc'; canLeft: boolean; canRight: boolean; frozen: boolean; grouped?: boolean }>()
const emit = defineEmits<{ sort: [direction?: 'asc' | 'desc']; filter: []; move: [step: -1 | 1]; freeze: []; unfreeze: [] }>()
function shortcut(event: KeyboardEvent, step: -1 | 1, allowed: boolean) {
  if (!event.altKey) return
  event.preventDefault()
  if (allowed) emit('move', step)
}
</script>
<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button type="button" size="icon-xs" variant="ghost" :aria-label="label + '列菜单'"
        @keydown.left="shortcut($event, -1, canLeft)" @keydown.right="shortcut($event, 1, canRight)">
        <ChevronDown aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start">
      <DropdownMenuItem :disabled="direction === 'asc'" @select="emit('sort', 'asc')"><ArrowUp />升序</DropdownMenuItem>
      <DropdownMenuItem :disabled="direction === 'desc'" @select="emit('sort', 'desc')"><ArrowDown />降序</DropdownMenuItem>
      <DropdownMenuItem :disabled="!direction" @select="emit('sort')"><X />清除此列排序</DropdownMenuItem>
      <DropdownMenuItem @select="emit('filter')"><ListFilter />筛选此列</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem :disabled="!canLeft" @select="emit('move', -1)"><ArrowLeft />{{ grouped ? '左移指标组' : '左移一列' }}<DropdownMenuShortcut>Alt ←</DropdownMenuShortcut></DropdownMenuItem>
      <DropdownMenuItem :disabled="!canRight" @select="emit('move', 1)"><ArrowRight />{{ grouped ? '右移指标组' : '右移一列' }}<DropdownMenuShortcut>Alt →</DropdownMenuShortcut></DropdownMenuItem>
      <DropdownMenuItem @select="emit('freeze')"><PanelLeft />冻结到此列</DropdownMenuItem>
      <DropdownMenuItem v-if="frozen" @select="emit('unfreeze')"><X />取消冻结</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
