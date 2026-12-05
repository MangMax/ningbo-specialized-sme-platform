<script setup lang="ts">
import { projectionDisplay } from '#sme-roster/lib/platform/projection-display'
import { computed } from 'vue'
import { ChevronRight, ExternalLink } from '@lucide/vue'
import type { RecognizedDirectoryRow } from '#sme-roster/lib/platform/recognized-directory'
import { RDJB_TITLE_CODES } from '#sme-roster/lib/platform/recognized-evidence'
import { PLATFORM_RDJBS } from '#sme-roster/lib/labels'
import { formatFetchTime } from '#sme-roster/lib/reconcile-time'
import { Badge } from '#core/app/components/ui/badge'
import { Button } from '#core/app/components/ui/button'
import PlatformArchiveRows from './PlatformArchiveRows.vue'
import type { ArchiveSort } from '../../lib/platform/archive-columns'

const props = defineProps<{ view: 'records' | 'isolated'; rows: RecognizedDirectoryRow[]; loading?: boolean; columns?: string[]; sorts?: ArchiveSort[]; disableSort?: boolean }>()
const emit = defineEmits<{ 'open-record': [recordId: number]; sort: [field: string] }>()

type RecordRow = Extract<RecognizedDirectoryRow, { kind: 'record' }>
const records = computed(() => props.rows.filter((row): row is RecordRow => row.kind === 'record'))
const isolated = computed(() => props.rows.filter((row): row is Extract<RecognizedDirectoryRow, { kind: 'observation' }> => row.kind === 'observation'))
const projectionTitle = (rawCode: string) => PLATFORM_RDJBS[rawCode] ?? rawCode
const missing = (value: string | number | null | undefined) => value === null || value === undefined || value === '' ? '未提供' : String(value)
const time = (value: string | null) => value ? formatFetchTime(value) ?? value : '未提供'
const enterprise = (row: RecordRow) => {
  if (row.enterpriseNames.length === 1) return row.enterpriseNames[0]!
  if (row.enterpriseNames.length > 1) return `${row.enterpriseNames.length} 家企业归属冲突`
  return row.matchedVersion.nameRaw ?? '未匹配主体'
}
const enterpriseId = (row: RecordRow) => row.enterpriseIds.length === 1 ? row.enterpriseIds[0]! : null
/** Navigate using the title actually returned on this row. */
const currentQuery = (row: RecordRow) => {
  const titleCode = RDJB_TITLE_CODES[row.matchedVersion.titleRaw ?? '']
  const q = row.enterpriseNames.length === 1 ? row.enterpriseNames[0] : row.matchedVersion.nameRaw ?? row.matchedVersion.usccRaw ?? undefined
  return { titleCode, q }
}
const conflictLabel: Record<string, string> = {
  enterprise_assignment_conflict: '企业归属冲突',
  unverifiable_observation: '存在内容未核实观察',
}
</script>

<template>
  <div class="min-w-0" data-testid="platform-recognized-directory-table">
    <PlatformArchiveRows v-if="view === 'records'" source="recognized-directory" view="records" :rows="records"
      :row-id="row => row.record.id" label="平台认定目录" test-id="platform-recognized-directory"
      :columns="columns" :sorts="sorts" :disabled="disableSort" @sort="emit('sort', $event)">
      <template #enterprise="{ row }">
        <NuxtLink v-if="enterpriseId(row) != null" :to="`/enterprises/${enterpriseId(row)}`" class="font-medium hover:underline">{{ enterprise(row) }}</NuxtLink>
        <span v-else class="font-medium">{{ enterprise(row) }}</span>
        <span class="text-muted-foreground mt-1 block break-words font-mono text-xs">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.usccRaw) }}</span>
      </template>
      <template #validityDateRaw="{ row }">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.validityDateRaw) }}</template>
      <template #maintenanceBatch="{ row }">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.maintenanceBatch) }}</template>
      <template #district="{ row }">{{ projectionDisplay(row.matchedVersion, row.matchedVersion.district) }}</template>
      <template #titleRaw="{ row }">
        <NuxtLink
          v-if="currentQuery(row).titleCode || currentQuery(row).q"
          :to="{ path: '/current-enterprises', query: { ...(currentQuery(row).titleCode ? { titleCode: currentQuery(row).titleCode } : {}), ...(currentQuery(row).q ? { q: currentQuery(row).q } : {}) } }"
          class="hover:text-primary font-medium hover:underline"
          title="查看当前有效资格"
          data-testid="platform-recognized-current-link"
        >
          {{ projectionDisplay(row.matchedVersion, row.matchedVersion.titleRaw, projectionTitle) }}
        </NuxtLink>
        <span v-else>{{ projectionDisplay(row.matchedVersion, row.matchedVersion.titleRaw, projectionTitle) }}</span>
        <div v-if="row.conflicts.filter(value => value !== 'title_conflict').length" class="mt-1 flex flex-wrap gap-1">
          <Badge v-for="conflict in row.conflicts.filter(value => value !== 'title_conflict')" :key="conflict" variant="warning">{{ conflictLabel[conflict] ?? conflict }}</Badge>
        </div>
      </template>
      <template #action="{ row }"><Button variant="ghost" size="icon-sm" class="text-muted-foreground hover:text-foreground min-h-11 w-auto gap-1 px-2 sm:min-h-7 sm:min-w-7" :disabled="loading" title="查看详情" @click="emit('open-record', row.record.id)"><ChevronRight class="size-4" aria-hidden="true" /><span class="sm:sr-only">查看详情</span></Button></template>
    </PlatformArchiveRows>
    <PlatformArchiveRows v-else source="recognized-directory" view="isolated" :rows="isolated"
      :row-id="row => row.relationId" label="隔离的目录观察" test-id="platform-recognized-directory-isolated"
      :columns="columns" :sorts="sorts" :disabled="disableSort" @sort="emit('sort', $event)">
      <template #relationId="{ row }">行 #{{ row.relationId }} · 查询 #{{ row.queryId }}</template>
      <template #nameRaw="{ row }">{{ missing(row.nameRaw) }}<span class="text-muted-foreground mt-1 block break-words font-mono text-xs">{{ missing(row.usccRaw) }}</span><span v-if="row.enterpriseName" class="text-muted-foreground mt-1 block text-xs">已归属 {{ row.enterpriseName }}</span></template>
      <template #titleRaw="{ row }">{{ PLATFORM_RDJBS[row.titleRaw ?? ''] ?? missing(row.titleRaw) }}</template>
      <template #capturedAt="{ row }">{{ time(row.queriedAt) }}</template>
      <template #reason="{ row }">
        <div class="flex flex-wrap gap-1">
          <Badge v-if="row.identityState === 'missing_key'" variant="warning">缺少平台业务编号</Badge>
          <Badge v-else-if="row.identityState === 'conflict'" variant="error">平台编号冲突</Badge>
          <Badge v-if="row.contentState === 'unverifiable'" variant="warning">原文内容无法核实</Badge>
        </div>
      </template>
      <template #action="{ row }"><NuxtLink :to="{ path: '/platform-queries', query: { queryId: row.queryId } }" class="rounded-sm focus-visible:outline-2 focus-visible:outline-ring inline-flex min-h-11 items-center sm:min-h-7 gap-1 text-xs hover:underline">查看原查询<ExternalLink class="size-3" aria-hidden="true" /></NuxtLink></template>
    </PlatformArchiveRows>
  </div>
</template>
