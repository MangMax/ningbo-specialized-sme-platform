<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '#core/app/components/ui/button'
import { Badge } from '#core/app/components/ui/badge'
import { Alert } from '#core/app/components/ui/alert'
import { useRosterExportRequestLog } from '../../composables/useRosterExportRequestLog'
import { TASK_EXPORTS } from '../../../lib/sme-roster/task-exports'

defineEmits<{ open: [id: string] }>()
const { entries: exportRequests } = useRosterExportRequestLog()
const acceptedExports = computed(() => TASK_EXPORTS
  .map(entry => ({ entry, request: exportRequests.value[`${entry.titleCode}:initial`] }))
  .filter((item): item is { entry: typeof item.entry, request: { clientRequestId: string, jobId: string } } => !!item.request?.jobId)
  .map(item => ({ entry: item.entry, jobId: item.request.jobId })))
</script>

<template>
  <Alert v-if="acceptedExports.length" role="region" data-testid="export-request-bar" aria-label="本次导出" class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
      <Badge variant="solid">已受理</Badge>
      <span class="text-sm">已受理的导出请求 · {{ acceptedExports.map(item => item.entry.label).join(' / ') }}</span>
    </div>
    <div class="flex flex-wrap gap-2">
      <Button v-for="item in acceptedExports" :key="item.jobId" size="sm" variant="outline" class="min-h-11 sm:min-h-0" @click="$emit('open', item.jobId)">查看 · {{ item.entry.label }}</Button>
    </div>
  </Alert>
</template>
