<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import SectionCard from '#core/app/components/SectionCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Button } from '#core/app/components/ui/button'
import { Badge } from '#core/app/components/ui/badge'
import { Empty, EmptyTitle } from '#core/app/components/ui/empty'
import { Tabs, TabsList, TabsTrigger } from '#core/app/components/ui/tabs'
import VisitActionDialog from '../components/VisitActionDialog.vue'
import { statusLabels, actionLabels, type OrderList, type UpdateAction } from '../../lib/visit-flow'

const load = () => $fetch<OrderList>('/api/visit-transfers', { retry: 0 })
const data = ref<Awaited<ReturnType<typeof load>>>()
const busy = ref(false)
const error = ref<unknown>()
const feedback = ref('')
const active = ref('all')
const current = ref<{ action: UpdateAction; id: string; version: number }>()
const filtered = computed(() => data.value?.items.filter(row => active.value === 'all' || row.party === active.value))
const description = computed(() => data.value?.items.find(row => row.id === current.value?.id)?.name ?? '')
async function refresh() {
  if (busy.value) return
  busy.value = true
  try {
    data.value = await load()
    error.value = undefined
  } catch (e) {
    if ([401, 403].includes((e as { statusCode?: number }).statusCode ?? 0)) data.value = undefined
    error.value = e
  } finally { busy.value = false }
}
function saved() {
  feedback.value = actionLabels[current.value!.action] + '已提交。'
  current.value = undefined
  void refresh()
}
onMounted(refresh)
</script>
<template>
  <WorkspacePage title="我的走访流转" mode="scroll" description="查看我发起和接收的试点新单。" :busy="busy">
    <template #actions>
      <Button variant="outline" size="sm" as-child><NuxtLink to="/enterprise-library">企业基础库</NuxtLink></Button>
      <Button size="sm" :disabled="busy" @click="refresh">刷新</Button>
    </template>
    <TableFailureState v-if="error" title="流转单暂时无法加载" :error="error" :pending="busy" @retry="refresh" />
    <p v-if="feedback" role="status" class="text-sm text-success">{{ feedback }}</p>
    <template v-if="data">
      <p v-if="!data.writable" class="text-sm text-warning">试点已暂停写入，仍可核对历史。</p>
      <Tabs v-model="active">
        <TabsList aria-label="流转范围">
          <TabsTrigger value="all">全部</TabsTrigger>
          <TabsTrigger value="receiver">我接收的</TabsTrigger>
          <TabsTrigger value="sender">我发起的</TabsTrigger>
        </TabsList>
      </Tabs>
      <Empty v-if="!filtered?.length"><EmptyTitle>当前范围暂无流转单</EmptyTitle></Empty>
      <SectionCard v-for="order in filtered" :key="order.id" :title="order.name" class="wrap-anywhere"
        :description="(order.party === 'sender' ? '我发起的' : '我接收的') + ' · 走访 #' + order.visitId + ' · ' + (order.visitDate ?? '日期未登记')">
        <template #actions><Badge :variant="order.status === 'approved' ? 'success' : order.status === 'pending' ? 'info' : 'quiet'">{{ statusLabels[order.status] }}</Badge></template>
        <div class="space-y-3 text-sm">
          <p v-if="order.handedOver" class="text-warning">此单已移交原系统办理，仅供查阅。</p>
          <p>{{ order.sender }} → {{ order.receiver }}</p>
          <p class="font-medium">{{ order.items.join(' · ') }}</p>
          <p class="text-muted-foreground">流转单号 {{ order.id }}</p>
          <ol class="space-y-2 border-l pl-3">
            <li v-for="entry in order.history" :key="entry.version">
              <p>{{ actionLabels[entry.action] }} · {{ entry.action === 'approve' || entry.action === 'return' ? order.receiver : order.sender }} · {{ new Date(entry.actedAt).toLocaleString('zh-CN') }}</p>
              <p class="whitespace-pre-line text-muted-foreground">{{ entry.note }}</p>
            </li>
          </ol>
          <div class="flex flex-wrap gap-2">
            <Button as-child size="sm" variant="outline"><NuxtLink :to="'/enterprise-history?enterpriseId=' + order.enterpriseId + '#visit-' + order.visitId">查看走访</NuxtLink></Button>
            <Button v-for="action in order.actions" :key="action" size="sm" :disabled="busy || !!error"
              :variant="action === 'approve' || action === 'resubmit' ? 'default' : 'outline'"
              @click="current = { action, id: order.id, version: order.version }">{{ actionLabels[action] }}</Button>
          </div>
        </div>
      </SectionCard>
    </template>
    <VisitActionDialog v-if="current" :target="current" :description="description" @close="current = undefined" @saved="saved" />
  </WorkspacePage>
</template>
