<script setup lang="ts">
import { onMounted, ref } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import DataTableCard from '#core/app/components/DataTableCard.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Button } from '#core/app/components/ui/button'
import { Empty, EmptyTitle, EmptyDescription } from '#core/app/components/ui/empty'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '#core/app/components/ui/table'
import EconomicIndicatorScope from '../components/EconomicIndicatorScope.vue'
import EconomicIndicatorMaterials from '../components/EconomicIndicatorMaterials.vue'
import { displayRevenue, type AdoptedRevenue, type IndicatorScope } from '../../lib/contracts'

import { metricLabels } from '../../lib/metrics'

const selecting = ref(false)
const detail = ref<{ scope: IndicatorScope; name: string }>()
const rows = ref<AdoptedRevenue[]>([])
const loading = ref(true)
const failed = ref(false)
const page = ref(1)
const limit = ref(25)
const total = ref(0)
let attempt = 0
let requested = { page: 1, limit: 25 }
async function refresh(nextPage = page.value, nextLimit = limit.value) {
  requested = { page: nextPage, limit: nextLimit }
  const revision = ++attempt
  loading.value = true
  failed.value = false
  try {
    const response = await $fetch<{ rows: AdoptedRevenue[]; total: number }>('/api/economic-indicators/values', { query: { page: nextPage, limit: nextLimit } })
    if (revision !== attempt) return
    rows.value = response.rows
    total.value = response.total
    page.value = nextPage
    limit.value = nextLimit
  } catch { if (revision === attempt) failed.value = true }
  finally { if (revision === attempt) loading.value = false }
}
function open(scope: IndicatorScope, name: string) {
  selecting.value = false
  detail.value = { scope: { metric: scope.metric, enterpriseId: scope.enterpriseId, year: scope.year, basis: scope.basis }, name }
}
onMounted(refresh)
</script>

<template>
  <WorkspacePage title="经济指标" description="查看企业各年度、各口径的已采用指标。">
    <DataTableCard :body-busy="loading" toolbar-label="年度指标操作">
      <template #toolbar><div class="flex w-full items-center justify-between gap-2"><h2 class="font-medium">年度指标</h2><div class="flex flex-wrap gap-2"><Button as-child size="sm" variant="outline"><NuxtLink to="/indicator-workbook">Excel 批量录入</NuxtLink></Button><Button size="sm" @click="selecting = true">管理指标材料</Button></div></div></template>
      <template #status><TableLoadingStatus kind="economic-indicators" :loading="loading" label="正在读取指标…" /><TableFailureState v-if="failed" title="指标读取失败" :compact="!!rows.length" @retry="refresh(requested.page, requested.limit)" /></template>
      <div class="data-table-scroll">
        <Empty v-if="!loading && !failed && !rows.length"><EmptyTitle>暂无已采用指标</EmptyTitle><EmptyDescription>选择企业并录入材料后，可指定采用值。</EmptyDescription></Empty>
        <Table v-if="rows.length" class="data-table hidden sm:table"><TableHeader><TableRow><TableHead>企业</TableHead><TableHead>指标</TableHead><TableHead>年度</TableHead><TableHead>口径</TableHead><TableHead>采用指标</TableHead></TableRow></TableHeader>
          <TableBody><TableRow v-for="row in rows" :key="row.valueId"><TableCell>{{ row.name }}</TableCell><TableCell>{{ metricLabels[row.metric] }}</TableCell><TableCell>{{ row.year }}</TableCell><TableCell>{{ row.basis }}</TableCell><TableCell><Button size="sm" variant="link" class="h-auto px-0" @click="open(row, row.name)" :aria-label="displayRevenue(row) + '，查看材料'">{{ displayRevenue(row) }}</Button></TableCell></TableRow></TableBody>
        </Table>
        <article v-for="row in rows" :key="row.valueId" class="space-y-1 border-b p-3 sm:hidden"><h3 class="font-medium">{{ row.name }}</h3><p class="text-sm text-muted-foreground">{{ row.year }} 年 · {{ row.basis }}</p><p class="text-sm">{{ metricLabels[row.metric] }}</p><div class="flex items-center justify-between"><Button size="sm" variant="link" class="h-auto px-0" @click="open(row, row.name)" :aria-label="displayRevenue(row) + '，查看材料'">{{ displayRevenue(row) }}</Button></div></article>
      </div>
      <template #footer><TablePagination v-if="total" in-card unit="条" :page="page" :total="total" :page-size="limit" :max-page-size="100" :loading="loading" @update:page="refresh($event)" @update:page-size="refresh(1, $event)" /></template>
    </DataTableCard>
    <EconomicIndicatorScope v-if="selecting" @close="selecting = false" @select="open" />
    <EconomicIndicatorMaterials v-if="detail" :scope="detail.scope" :name="detail.name" @close="detail = undefined" @adopted="refresh" />
  </WorkspacePage>
</template>
