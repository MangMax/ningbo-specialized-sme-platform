<script setup lang="ts">
import { useQuery } from '@pinia/colada'
import { computed } from 'vue'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import SectionCard from '#core/app/components/SectionCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Button } from '#core/app/components/ui/button'
import { visitTypes } from '../../lib/history'

const route = useRoute()
const id = computed(() => String(route.query.enterpriseId ?? ''))
const { data, error, isLoading, refetch } = useQuery({
  key: () => ['enterprise-history', id.value],
  query: ({ entry }) => $fetch('/api/enterprise-history', { query: { enterpriseId: entry.key[1] } }),
})
</script>

<template>
  <WorkspacePage title="走访与转办" description="仅查看旧系统原单。审核与办理仍在旧系统进行。" mode="scroll" :busy="isLoading">
    <template #actions>
      <Button as-child variant="outline" size="sm"><NuxtLink to="/enterprise-library">返回企业基础库</NuxtLink></Button>
    </template>
    <SectionCard :title="data?.name ?? '企业历史'">
      <template #actions>
        <Button size="sm" variant="outline" :disabled="isLoading" @click="refetch()">刷新</Button>
      </template>
      <TableFailureState v-if="error" title="走访与转办暂时无法加载" :error="error" :compact="Boolean(data)" :description="data ? undefined : '请稍后重新加载原单。'" :pending="isLoading" @retry="refetch()" />
      <p v-if="isLoading && !data" role="status">正在读取原单…</p>
      <div v-if="data" class="grid min-w-0 gap-6 text-sm wrap-anywhere lg:grid-cols-2">
        <section>
          <h3 class="mb-3 font-semibold">转办单（{{ data.transfers.length }}）</h3>
          <p v-if="!data.transfers.length" class="text-muted-foreground">暂无转办单</p>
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
            <p class="whitespace-pre-line">转办备注　{{ ticket.transferNote || '未填写' }}</p>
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
          </article>
        </section>
      </div>
      <details v-if="data" class="mt-4 border-t pt-3 text-sm text-muted-foreground">
        <summary class="cursor-pointer text-foreground">数据出处</summary>
        <p class="mt-2 wrap-anywhere">转办单按原单号对应旧系统的 <code>nb_zjtx.visit_transfer.id</code>，走访按走访号对应 <code>nb_zjtx.enterprise_visit.id</code>。</p>
      </details>
    </SectionCard>
  </WorkspacePage>
</template>
