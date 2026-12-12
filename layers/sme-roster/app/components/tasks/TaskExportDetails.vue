<script setup lang="ts">
import type { TaskSummary } from '../../../lib/sme-roster/task-summary'

defineProps<{ data: TaskSummary; format: (iso: string | null | undefined, empty: string) => string }>()
</script>

<template>
  <template v-if="data.export">
    <dt class="text-muted-foreground">生成时间</dt><dd>{{ format(data.export.generatedAt, '尚未生成') }}</dd>
    <dt class="text-muted-foreground">快照边界</dt><dd>{{ format(data.export.snapshotStartedAt, '尚未固定') }}</dd>
    <dt class="text-muted-foreground">规则版本</dt><dd class="break-all">{{ data.export.ruleVersion ?? '尚未记录' }}</dd>
    <template v-if="data.export.dataVersion"><dt class="text-muted-foreground">数据版本</dt><dd class="break-all font-mono text-xs">{{ data.export.dataVersion }}</dd></template>
    <template v-if="data.export.artifact"><dt class="text-muted-foreground">SHA-256</dt><dd class="break-all font-mono text-xs">{{ data.export.artifact.sha256 }}</dd></template>
    <template v-if="data.export.regenerateOf"><dt class="text-muted-foreground">重新生成自</dt><dd class="break-all"><NuxtLink :to="{ path: '/tasks', query: { tab: 'sme-roster', group: 'export', job: data.export.regenerateOf } }" class="text-primary underline">{{ data.export.regenerateOf }}</NuxtLink></dd></template>
  </template>
</template>
