<script setup lang="ts">
import { useQuery } from '@pinia/colada'
import { computed, ref, watch, nextTick } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import SectionCard from '#core/app/components/SectionCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Button } from '#core/app/components/ui/button'
import { visitTypes } from '../../lib/history'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '#core/app/components/ui/tabs'
import { Empty, EmptyTitle } from '#core/app/components/ui/empty'
import { Badge } from '#core/app/components/ui/badge'
import VisitActionDialog from '../components/VisitActionDialog.vue'
import { useAdminSession } from '#core/app/composables/useAdminSession'

const { user } = useAdminSession()
const route = useRoute()
const id = computed(() => String(route.query.enterpriseId ?? ''))
const { data, error, isLoading, refetch } = useQuery({
  key: () => ['enterprise-history', id.value, user.value?.id ?? 'anonymous'],
  query: ({ entry }) => $fetch('/api/enterprise-history', { query: { enterpriseId: entry.key[1] } }),
})
const newVisit = ref<number>()
const receipt = ref('')
const states: Record<number, string> = { 1: '待处理', 2: '待处室审核', 3: '审核通过', 4: '已驳回' }
function status(code: number | null) {
  return code == null ? '状态未登记' : states[code] ?? '状态待核'
}
function saved(ids: string[]) {
  receipt.value = '已提交 ' + ids.length + ' 张流转单。'
  newVisit.value = undefined
}
watch(id, () => { newVisit.value = undefined; receipt.value = '' })
watch([data, () => route.hash], async () => {
  if (!data.value || !/^#visit-\d+$/.test(route.hash)) return
  await nextTick()
  document.getElementById(route.hash.slice(1))?.scrollIntoView({ block: 'center' })
}, { immediate: true })
</script>

<template>
  <WorkspacePage title="企业服务历史" description="查阅企业原单及服务记录。历史流转单仍在原系统办理。" mode="scroll" :busy="isLoading">
    <template #actions>
      <Button v-if="data?.canViewOrders" as-child size="sm"><NuxtLink to="/visit-transfers">我的走访流转</NuxtLink></Button>
      <Button as-child variant="outline" size="sm"><NuxtLink to="/enterprise-library">企业基础库</NuxtLink></Button>
    </template>
    <p v-if="data?.policyUnavailable" role="alert" class="text-sm text-warning">流转授权配置暂不可用，历史仍可查阅。请联系运维，恢复后刷新。</p>
    <p v-if="receipt" role="status" class="text-sm text-success">{{ receipt }}</p>
    <SectionCard :title="data?.name ?? '企业历史'">
      <template #actions>
        <Button size="sm" variant="outline" :disabled="isLoading" @click="refetch()">刷新</Button>
      </template>
      <TableFailureState v-if="error" title="企业服务历史暂时无法加载" :error="error" :compact="Boolean(data)" :pending="isLoading" @retry="refetch()" />
      <p v-if="isLoading && !data" role="status">正在读取原单…</p>
      <Tabs v-if="data" :key="id" default-value="visits" class="gap-4 text-sm wrap-anywhere">
        <TabsList aria-label="服务类别" class="max-w-full">
          <TabsTrigger value="visits">走访流转</TabsTrigger>
          <TabsTrigger value="demands">诉求</TabsTrigger>
          <TabsTrigger value="training">培训</TabsTrigger>
          <TabsTrigger value="service">服务团</TabsTrigger>
        </TabsList>
        <TabsContent value="visits">
          <div class="grid min-w-0 gap-6 text-sm wrap-anywhere lg:grid-cols-2">
            <section>
              <h3 class="mb-3 font-semibold">流转单（{{ data.transfers.length }}）</h3>
              <p v-if="!data.transfers.length" class="text-muted-foreground">暂无流转单</p>
              <article v-for="ticket in data.transfers" :key="ticket.sourceId" class="space-y-2 border-t py-4">
                <div class="flex flex-wrap justify-between gap-2 font-medium">
                  <span>{{ ticket.transferNo }}</span>
                  <span>{{ ticket.reviewStatus }}</span>
                </div>
                <p class="text-muted-foreground">原单 #{{ ticket.sourceId }} · 提交于 {{ ticket.submittedAt ?? '时间未登记' }}</p>
                <a v-if="ticket.visitLinkStatus === 'linked'" class="text-primary underline" :href="`#visit-${ticket.sourceVisitId}`">
                  查看走访 #{{ ticket.sourceVisitId }}
                </a>
                <p v-else class="text-warning">
                  {{ ticket.sourceVisitId ? '走访 #' + ticket.sourceVisitId + ' · ' : '' }}{{ ticket.visitLinkStatus === 'missing' ? '无对应走访' : '企业身份不一致，未关联走访' }}
                </p>
                <p class="whitespace-pre-line">流转备注　{{ ticket.transferNote || '未填写' }}</p>
                <p v-if="ticket.reviewedAt">审核时间　{{ ticket.reviewedAt }}</p>
                <p v-if="ticket.reviewComment" class="whitespace-pre-line">审核意见　{{ ticket.reviewComment }}</p>
              </article>
            </section>
            <section>
              <h3 class="mb-3 font-semibold">走访记录（{{ data.visits.length }}）</h3>
              <p v-if="!data.visits.length" class="text-muted-foreground">暂无走访记录</p>
              <article v-for="visit in data.visits" :id="`visit-${visit.sourceId}`" :key="visit.sourceId" class="space-y-2 border-t py-4">
                <div class="flex flex-wrap justify-between gap-2 font-medium">
                  <span>走访 #{{ visit.sourceId }} · {{ visit.visitDate ?? '日期未登记' }}</span>
                  <span>{{ visit.saveStatus === 1 ? '暂存' : visit.saveStatus === 0 ? '正常' : '状态未知' }}</span>
                </div>
                <p class="text-muted-foreground">申报年度 {{ visit.declareYear ?? '未登记' }} · {{ visit.visitType == null ? '类型未设置' : visitTypes[visit.visitType] ?? '其他类型' }}</p>
                <p class="whitespace-pre-line">企业诉求　{{ visit.enterpriseAppealRecord || '未填写' }}</p>
                <p class="whitespace-pre-line">办理建议　{{ visit.appealResolutionSuggestion || '未填写' }}</p>
                <Button v-if="data.options?.receivers.length && visit.saveStatus === 0 && visit.visitDate && !data.options.conflicts.includes(String(visit.sourceId))"
                  size="sm" variant="outline" :disabled="isLoading || !!error" @click="newVisit = visit.sourceId">发起流转</Button>
              </article>
            </section>
          </div>
        </TabsContent>
        <TabsContent value="demands">
          <Empty v-if="!data.demands.length"><EmptyTitle>暂无独立诉求单</EmptyTitle></Empty>
          <article v-for="row in data.demands" :key="row.sourceId" class="space-y-2 border-t py-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="font-medium">{{ row.typeNames.join('、') || '未分类诉求' }}</h3>
              <Badge variant="outline">{{ row.handlingStatus ?? '未登记状态' }}</Badge>
            </div>
            <p class="whitespace-pre-line">{{ row.remark || '暂无备注' }}</p>
            <p class="text-muted-foreground">诉求 #{{ row.sourceId }} · 建单 {{ row.createdAt ?? '时间未登记' }}</p>
          </article>
        </TabsContent>
        <TabsContent value="training">
          <Empty v-if="!data.training.length"><EmptyTitle>暂无培训任务明细</EmptyTitle></Empty>
          <article v-for="{ task, assignment } in data.training" :key="assignment.sourceId" class="space-y-2 border-t py-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="font-medium">{{ task.name || '专题培训' }}</h3>
              <Badge :variant="assignment.completionState === 1 ? 'success' : 'quiet'">{{ assignment.completionState === 1 ? '已完成' : assignment.completionState === 0 ? '未完成' : '状态待核' }}</Badge>
            </div>
            <p>计划时间　{{ task.scheduledAt ?? '未登记' }} · {{ task.place || '地点未登记' }}</p>
            <p>明细时间　{{ assignment.trainingTime ?? '未登记' }}</p>
            <p class="text-muted-foreground">任务 #{{ task.sourceId }} · 明细 #{{ assignment.sourceId }} · 报名、签到暂无凭据</p>
          </article>
        </TabsContent>
        <TabsContent value="service">
          <Empty v-if="!data.services.length"><EmptyTitle>暂无服务团任务</EmptyTitle></Empty>
          <article v-for="task in data.services" :key="task.sourceId" class="space-y-3 border-t py-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h3 class="font-medium">{{ task.organization || '服务团' }} · 任务 #{{ task.sourceId }}</h3>
              <Badge variant="outline">{{ status(task.status) }}</Badge>
            </div>
            <p class="whitespace-pre-line">{{ task.content || '服务内容未登记' }}</p>
            <p class="text-muted-foreground">提交时间　{{ task.submittedAt ?? '未登记' }}</p>
            <p v-if="!task.rounds.length">暂无可核实的服务记录</p>
            <section v-for="round in task.rounds" :key="round.sourceId" class="space-y-1 border-l pl-3">
              <h4 class="font-medium">对接 {{ round.contactedAt ?? '时间未登记' }} · {{ status(round.status) }}</h4>
              <p class="whitespace-pre-line">反馈 #{{ round.sourceId }}　{{ round.feedback || '未填写' }}</p>
              <p v-if="round.opinion" class="whitespace-pre-line">处室意见　{{ round.opinion }}</p>
            </section>
          </article>
        </TabsContent>
      </Tabs>
      <VisitActionDialog v-if="newVisit && data?.options" :target="{ action: 'submit', enterpriseId: data.id, visitId: newVisit, receivers: data.options.receivers }"
        :description="data.name + ' · 走访 #' + newVisit" @close="newVisit = undefined" @saved="saved" />
    </SectionCard>
  </WorkspacePage>
</template>
