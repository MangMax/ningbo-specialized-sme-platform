<script setup lang="ts">
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '#core/app/components/ui/select'
defineProps<{ modelValue: string; options: { value: string; label: string }[]; placeholder: string; ariaLabel: string; disabled?: boolean; selectedLabel?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
</script>
<template>
  <Select :model-value="modelValue ? 'value:' + modelValue : 'auto'" :disabled="disabled" @update:model-value="v => emit('update:modelValue', String(v).slice(6))">
    <SelectTrigger class="w-full min-w-0" :aria-label="ariaLabel">
      <SelectValue>{{ options.find(option => option.value === modelValue)?.label ?? selectedLabel ?? placeholder }}</SelectValue>
    </SelectTrigger>
    <SelectContent><SelectItem class="min-h-9" value="auto">{{ placeholder }}</SelectItem>
      <SelectItem v-for="option in options" :key="option.value" :value="'value:' + option.value" class="min-h-9">{{ option.label }}</SelectItem>
    </SelectContent>
  </Select>
</template>
