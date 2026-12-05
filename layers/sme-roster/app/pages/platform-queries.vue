<script setup lang="ts">
import TableToolbar from '#core/app/components/TableToolbar.vue'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { GitCompareArrows } from '@lucide/vue'
import { ENTERPRISE_LIST_TITLE, PLATFORM_INTERFACES, PLATFORM_QUERY_STATUSES, PLATFORM_RDJBS } from '#sme-roster/lib/labels'
import type { PlatformQueriesResult } from '#sme-roster/lib/platform/read'
import { ROSTER_LEDGER_PATH } from '#sme-roster/lib/sme-roster/routes'
import { platformQuerySubject, platformFailureForDisplay } from '#sme-roster/lib/roster/platform-records'
import { formatFetchTime } from '#sme-roster/lib/reconcile-time'
import { Button } from '#core/app/components/ui/button'
import { Badge } from '#core/app/components/ui/badge'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '#core/app/components/ui/breadcrumb'
import { Skeleton } from '#core/app/components/ui/skeleton'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '#core/app/components/ui/empty'
import PlatformFilterSelect from '../components/PlatformFilterSelect.vue'
import SectionCard from '#core/app/components/SectionCard.vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import RosterPlatformQueryEvidence from '#sme-roster/app/components/PlatformQueryEvidence.vue'
import TablePagination from '#core/app/components/TablePagination.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import TableLoadingStatus from '#core/app/components/TableLoadingStatus.vue'

const route = useRoute()
const enterpriseId = computed(() => typeof route.query.enterpriseId === 'string' ? route.query.enterpriseId || undefined : undefined)
const queryKey = computed(() => typeof route.query.queryKey === 'string' ? route.query.queryKey || undefined : undefined)
const queryId = computed(() => {
  const id = route.query.queryId
  // Empty or repeated query IDs must fail validation instead of opening all queries.
  return id === undefined || typeof id === 'string' ? id : ''
})
const interfaceFilter = ref('')
const statusFilter = ref('')
const hasFilters = computed(() => Boolean(interfaceFilter.value || statusFilter.value))
function clearFilters() {
  interfaceFilter.value = ''
  statusFilter.value = ''
}
const scope = computed(() => JSON.stringify([enterpriseId.value, queryKey.value, queryId.value]))
const page = ref(1)
const pageSize = ref(50)
const data = shallowRef<PlatformQueriesResult>()
const isLoading = ref(false)
const error = ref('')
const paging = ref(false)
const footer = ref<HTMLElement>()
function changePage(next: number) {
  paging.value = true
  page.value = next
}
function changeSize(next: number) {
  pageSize.value = next
  changePage(1)
}
let generation = 0
let controller: AbortController | undefined
const params = computed(() => ({ interface: queryId.value === undefined ? interfaceFilter.value || undefined : undefined, status: queryId.value === undefined ? statusFilter.value || undefined : undefined, enterpriseId: enterpriseId.value, queryKey: queryKey.value, queryId: queryId.value, view: 'summary' as const, page: page.value, pageSize: pageSize.value }))
async function load() {
  const request = ++generation
  controller?.abort()
  controller = new AbortController()
  isLoading.value = true
  error.value = ''
  try {
    const result = await $fetch<PlatformQueriesResult>('/api/platform/queries', { query: params.value, signal: controller.signal, retry: 0 })
    if (request === generation) data.value = result
  } catch {
    if (request === generation) {
      const id = queryId.value
      error.value = id !== undefined && (!Number.isSafeInteger(Number(id)) || Number(id) < 1)
        ? '查询编号无效，请从来源记录重新打开。' : '暂时无法读取查询历史。'
    }
  }
  finally { if (request === generation) isLoading.value = false }
}
watch(scope, () => { paging.value = false; ++generation; controller?.abort(); data.value = undefined; page.value = 1 }, { flush: 'sync' })
watch([interfaceFilter, statusFilter], () => { paging.value = false; page.value = 1 }, { flush: 'sync' })
watch(params, () => { void load() }, { immediate: true })
watch(error, value => {
  if (value && paging.value) {
    footer.value?.querySelector<HTMLElement>('[data-testid="table-retry"]')?.focus({ preventScroll: true })
    footer.value?.scrollIntoView?.({ block: 'nearest' })
  }
}, { flush: 'post' })
onBeforeUnmount(() => { ++generation; controller?.abort() })
const rows = computed(() => data.value?.rows ?? [])
const sourcePage = computed(() => data.value?.page ?? page.value)
const sourcePageSize = computed(() => data.value?.pageSize ?? pageSize.value)
const parentPage = computed(() => {
  if (queryId.value !== undefined) {
    switch (rows.value[0]?.query.interface) {
      case 'apply_list': return { path: '/platform-declarations', title: '申报记录' }
      case 'business_list': return { path: '/platform-business-processes', title: '关联办理' }
      case 'recognized_list': return { path: '/platform-recognized-directory', title: '平台认定目录' }
    }
  }
  return { path: ROSTER_LEDGER_PATH, title: ENTERPRISE_LIST_TITLE }
})
// Only return through history when its previous entry is the actual source archive.
function returnToSource(event: MouseEvent) {
  if (queryId.value === undefined || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  const back = window.history.state?.back
  if (typeof back === 'string' && back.split(/[?#]/, 1)[0] === parentPage.value.path && rows.value.length) {
    event.preventDefault()
    window.history.back()
  }
}
const statusVariant = (status: string) => status === 'failed' ? 'destructive' : status === 'success' ? 'secondary' : 'quiet'
const label = (map: Record<string, string>, code: string) => map[code] ?? code
/** Secondary entry only: q matches enterprise name/USCC, so only those keys map to a filter. */
const USCC_LIKE_KEY = /^[0-9A-Z]{18}$/i
const recognizedDirectoryQuery = (key: string) => {
  if (USCC_LIKE_KEY.test(key)) return { q: key }
  if (key.startsWith('name:')) {
    const name = key.slice('name:'.length).trim()
    return name ? { q: name } : {}
  }
  return {}
}
// Recreate the lazy detail when the selected query changes.
const identity = (row: PlatformQueriesResult['rows'][number]) => JSON.stringify([scope.value, row.query])
</script>

<template>
  <WorkspacePage title="平台查询历史" mode="scroll" :busy="isLoading">
    <template #breadcrumb>
      <Breadcrumb aria-label="页面路径">
        <BreadcrumbList class="text-xs">
          <BreadcrumbItem>
            <BreadcrumbLink as-child class="hover:underline focus-visible:underline motion-reduce:transition-none">
              <NuxtLink :to="parentPage.path" @click.capture="returnToSource">{{ parentPage.title }}</NuxtLink>
            </BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbPage>平台查询历史</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    </template>
    <TableToolbar v-if="queryId === undefined" class="bg-card rounded-lg border p-3 sm:px-4" aria-label="查询历史筛选">
      <template #filters>
        <PlatformFilterSelect v-model="interfaceFilter" label="查询来源" placeholder="全部来源" :options="Object.keys(PLATFORM_INTERFACES)" :format-label="value => label(PLATFORM_INTERFACES, value)" class="w-full sm:w-40" />
        <PlatformFilterSelect v-model="statusFilter" label="查询状态" placeholder="全部状态" :options="Object.keys(PLATFORM_QUERY_STATUSES)" :format-label="value => label(PLATFORM_QUERY_STATUSES, value)" class="w-full sm:w-32" />
      </template>
    </TableToolbar>
    <div class="relative" :class="{ 'min-h-6': isLoading }">
      <TableLoadingStatus kind="platform-query" :loading="isLoading" label="正在加载平台查询历史…" />
      <p v-if="data || queryKey || enterpriseId || queryId" class="text-muted-foreground wrap-anywhere text-xs" aria-live="polite">
        <template v-if="queryId">原查询 #{{ queryId }}</template>
        <template v-else-if="data">共 {{ data.total.toLocaleString('zh-CN') }} 次查询 · 第 {{ sourcePage }} 页</template>
        <template v-if="queryKey"><span v-if="data || queryId"> · </span>查询对象 {{ platformQuerySubject(queryKey) }}</template>
        <template v-if="enterpriseId"><span v-if="data || queryId || queryKey"> · </span>企业 #{{ enterpriseId }}</template>
      </p>
    </div>
    <TableFailureState v-if="error && !paging" :title="`查询摘要第 ${page} 页加载失败`" :description="`${error}${data ? `；保留第 ${sourcePage} 页结果。` : ''}`" :pending="isLoading" @retry="load" />
    <template v-if="isLoading && !rows.length"><Skeleton v-for="i in 3" :key="i" class="h-24 w-full" /></template>
    <Empty v-else-if="!error && !rows.length"><EmptyHeader><EmptyMedia variant="icon"><GitCompareArrows aria-hidden="true" /></EmptyMedia><EmptyTitle>{{ queryId ? '未找到原查询' : hasFilters ? '没有符合筛选条件的查询' : '暂无平台查询历史' }}</EmptyTitle></EmptyHeader>
      <Button v-if="hasFilters && queryId === undefined" variant="outline" size="sm" @click="clearFilters">清除筛选</Button>
      <NuxtLink v-else-if="queryId === undefined && (enterpriseId || queryKey)" to="/platform-queries" class="text-sm underline">查看全部查询历史</NuxtLink>
    </Empty>
    <SectionCard v-for="row in rows" :key="identity(row)" :padded="false" :data-query-id="row.query.id">
      <template #header>
        <div class="flex min-w-0 flex-col gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{{ label(PLATFORM_INTERFACES, row.query.interface) }}</Badge>
            <Badge variant="secondary">{{ PLATFORM_RDJBS[row.query.rdjb] ?? (row.query.rdjb || '未记录') }}</Badge>
            <Badge :variant="statusVariant(row.query.status)">{{ label(PLATFORM_QUERY_STATUSES, row.query.status) }}</Badge>
            <span class="text-muted-foreground break-words text-xs">{{ platformQuerySubject(row.query.queryKey) }}</span>
            <span class="text-muted-foreground text-xs">查询 #{{ row.query.id }} · {{ formatFetchTime(row.query.queriedAt) ?? '时间未记录' }} · {{ row.query.relationCount }} 条记录</span>
            <NuxtLink v-if="row.query.interface === 'business_list'" :to="{ path: '/platform-business-processes', query: { q: row.query.queryKey } }" class="text-xs hover:underline">本地办理记录</NuxtLink>
            <NuxtLink v-if="row.query.interface === 'recognized_list'" :to="{ path: '/platform-recognized-directory', query: recognizedDirectoryQuery(row.query.queryKey) }" class="text-xs hover:underline">本地目录记录</NuxtLink>
          </div>
          <p v-if="row.query.failureReason" class="text-destructive break-all text-xs">失败原因：{{ platformFailureForDisplay(row.query.failureReason) }}</p>
        </div>
      </template>
      <RosterPlatformQueryEvidence :query-id="row.query.id" />
    </SectionCard>
    <footer v-if="queryId === undefined && rows.length" ref="footer" class="bg-card rounded-lg border p-3 sm:px-4" aria-label="查询历史翻页">
      <TableFailureState v-if="error && paging" compact :title="`查询摘要第 ${page} 页加载失败`"
        :description="`保留第 ${sourcePage} 页结果，共 ${data?.total} 次查询。`" :pending="isLoading" @retry="load" />
      <TablePagination :page="sourcePage" :page-size="sourcePageSize" :total="data?.total ?? 0" :loading="isLoading" unit="次查询" @update:page="changePage" @update:page-size="changeSize" />
    </footer>
  </WorkspacePage>
</template>
