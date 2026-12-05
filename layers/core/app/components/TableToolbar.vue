<script setup lang="ts">
import { ref } from 'vue'
import { SlidersHorizontal } from '@lucide/vue'
import ModalDialog from './ModalDialog.vue'
import { Button } from './ui/button'

const filterOpen = defineModel<boolean>('filterOpen', { default: false })
const trigger = ref<InstanceType<typeof Button>>()

function restoreFocus(event: Event) {
  event.preventDefault()
  trigger.value?.$el.focus()
}
</script>

<template>
  <div data-slot="table-toolbar" class="min-w-0">
    <div class="table-control-row">
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <slot name="filter-trigger">
          <Button v-if="$slots.filters" ref="trigger" aria-haspopup="dialog" type="button" size="sm" variant="outline" :aria-expanded="filterOpen"
            @click="filterOpen = true">
            <SlidersHorizontal aria-hidden="true" />筛选
          </Button>
        </slot>
        <slot name="sort" />
        <slot name="columns" />
      </div>
      <div v-if="$slots.actions" class="table-business-actions max-sm:basis-full empty:hidden"><slot name="actions" /></div>
    </div>
    <ModalDialog v-if="$slots.filters" v-model:open="filterOpen" title="筛选条件" size="lg" @close-auto-focus="restoreFocus">
      <div class="flex min-w-0 flex-wrap items-center gap-3"><slot name="filters" /></div>
      <template #footer>
        <slot name="filter-footer"><Button type="button" @click="filterOpen = false">完成</Button></slot>
      </template>
    </ModalDialog>
  </div>
</template>
