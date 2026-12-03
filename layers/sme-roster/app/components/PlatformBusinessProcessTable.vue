<script setup lang="ts">
import { projectionDisplay } from '#sme-roster/lib/platform/projection-display'
import { computed } from 'vue'
import { ChevronRight, ExternalLink } from '@lucide/vue'
import type { BusinessProcessRow } from '#sme-roster/lib/platform/business-processes'
import { formatFetchTime } from '#sme-roster/lib/reconcile-time'
import { PLATFORM_RDJBS, RELATION_DECLARE_KINDS } from '#sme-roster/lib/labels'
import { platformStatusVariant } from '#sme-roster/lib/platform/status-badge'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import PlatformArchiveRows from './PlatformArchiveRows.vue'
import type { ArchiveSort } from '../../lib/platform/archive-columns'

const props = defineProps<{ view: 'records' | 'isolated'; rows: BusinessProcessRow[]; loading?: boolean; columns?: string[]; sorts?: ArchiveSort[]; disableSort?: boolean }>()
const emit = defineEmits<{ 'open-record': [recordId: number]; sort: [field: string] }>()

const records = computed(() => props.rows.filter((row): row is Extract<BusinessProcessRow, { kind: 'record' }> => row.kind === 'record'))
const isolated = computed(() => props.rows.filter((row): row is Extract<BusinessProcessRow, { kind: 'observation' }> => row.kind === 'observation'))
const missing = (value: string | number | null | undefined) => value === null || value === undefined || value === '' ? '未提供' : String(value)
const titleLabel = (value: string | null | undefined) => PLATFORM_RDJBS[value ?? ''] ?? missing(value)
const declareKind = (value: string | null) => value ? RELATION_DECLARE_KINDS[value] ?? value : '未提供'
const time = (value: string | null) => value ? formatFetchTime(value) ?? value : '未提供'
const date = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : time(value)
const enterprise = (row: Extract<BusinessProcessRow, { kind: 'record' }>) => {
  if (row.enterpriseNames.length === 1) return row.enterpriseNames[0]!
  if (row.enterpriseNames.length > 1) return `${row.enterpriseNames.length} 家企业归属冲突`
  return row.matchedVersion.nameRaw ?? '未匹配主体'
}
const enterpriseId = (row: Extract<BusinessProcessRow, { kind: 'record' }>) => row.enterpriseIds.length === 1 ? row.enterpriseIds[0]! : null
const conflictLabel: Record<string, string> = {
  enterprise_assignment_conflict: '企业归属冲突',
  unverifiable_observation: '存在内容未核实观察',
}
</script>

<template>
  <div class="min-w-0" data-testid="platform-business-process-table">
    <PlatformArchiveRows v-if="view === 'records'" source="business-processes" view="records" :rows="records"
      :row-id="row => row.record.id" label="关联办理" test-id="platform-business-process"
      :columns="columns" :sorts="sorts" :disabled="disableSort" @sort="emit('sort', $event)">
      <template #enterprise="{ row }">
        <NuxtLink v-if="enterpriseId(row) != null" :to="`/enterprises/${enterpriseId(row)}`" class="font-medium hover:underline">{{ enterprise(row) }}</NuxtLink>
        <span v-else class="font-medium">{{ enterprise(row) }}</span>
        <span class="text-muted-foreground mt-1 block break-words font-mono text-xs">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.usccRaw) }}</span>
      </template>
      <template #titleRaw="{ row }">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.titleRaw, titleLabel) }}</template>
      <template #declareKind="{ row }">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.declareKind, declareKind) }}</template>
      <template #businessYear="{ row }">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.businessYear) }}</template>
      <template #status="{ row }">
        <div class="flex flex-wrap gap-1">
          <Badge :variant="platformStatusVariant(projectionDisplay(row.matchedVersion, row.matchedVersion.status))">
            {{ projectionDisplay(row.matchedVersion, row.matchedVersion.status) }}
          </Badge>
          <Badge v-for="conflict in row.conflicts" :key="conflict" variant="warning">{{ conflictLabel[conflict] ?? conflict }}</Badge>
        </div>
      </template>
      <template #batch="{ row }">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.batch) }}</template>
      <template #appliedAt="{ row, card }">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.appliedAt, card ? time : date) }}</template>
      <template #action="{ row }"><Button variant="ghost" size="icon-sm" class="text-muted-foreground hover:text-foreground min-h-11 w-auto gap-1 px-2 sm:min-h-7 sm:min-w-7" :disabled="loading" title="查看详情" @click="emit('open-record', row.record.id)"><ChevronRight class="size-4" aria-hidden="true" /><span class="sm:sr-only">查看详情</span></Button></template>
    </PlatformArchiveRows>
    <PlatformArchiveRows v-else source="business-processes" view="isolated" :rows="isolated"
      :row-id="row => row.relationId" label="缺编号办理观察" test-id="platform-business-process-isolated"
      :columns="columns" :sorts="sorts" :disabled="disableSort" @sort="emit('sort', $event)">
      <template #relationId="{ row }">行 #{{ row.relationId }} · 查询 #{{ row.queryId }}</template>
      <template #nameRaw="{ row }">{{ missing(row.nameRaw) }}<span class="text-muted-foreground mt-1 block break-words font-mono text-xs">{{ missing(row.usccRaw) }}</span><span v-if="row.enterpriseName" class="text-muted-foreground mt-1 block text-xs">已归属 {{ row.enterpriseName }}</span></template>
      <template #titleRaw="{ row }">{{ titleLabel(row.titleRaw) }}</template>
      <template #declareKind="{ row }">{{ declareKind(row.declareKind) }}</template>
      <template #businessYear="{ row }">{{ missing(row.businessYear) }}</template>
      <template #status="{ row }"><Badge :variant="platformStatusVariant(missing(row.status))">{{ missing(row.status) }}</Badge></template>
      <template #batch="{ row }">{{ missing(row.batch) }}</template>
      <template #appliedAt="{ row, card }">{{ card ? time(row.appliedAt) : date(row.appliedAt) }}</template>
      <template #reason="{ row }">
        <div class="flex flex-wrap gap-1">
          <Badge v-if="row.identityState === 'missing_key'" variant="warning">缺少平台业务编号</Badge>
          <Badge v-else-if="row.identityState === 'conflict'" variant="error">平台编号冲突</Badge>
          <Badge v-if="row.contentState === 'unverifiable'" variant="warning">原文内容无法核实</Badge>
        </div>
      </template>
      <template #action="{ row }"><NuxtLink :to="{ path: '/platform-queries', query: { queryId: row.queryId } }" class="rounded-sm focus-visible:outline-2 focus-visible:outline-ring inline-flex min-h-11 items-center sm:min-h-7 gap-1 text-xs hover:underline">查看原查询<ExternalLink class="size-3" aria-hidden="true" /></NuxtLink></template>
      <template #capturedAt="{ row }">{{ time(row.queriedAt) }}</template>
    </PlatformArchiveRows>
  </div>
</template>
