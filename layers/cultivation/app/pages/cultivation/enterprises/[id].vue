<script setup lang="ts">
import { useQuery } from '@pinia/colada'
import WorkspacePage from '#core/app/components/WorkspacePage.vue'
import SectionCard from '#core/app/components/SectionCard.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import { Button } from '#core/app/components/ui/button'
import type { CultivationHistory } from '../../../../server/history'

const route = useRoute()
const { data, isLoading, error, refetch } = useQuery({
  key: () => ['cultivation', String(route.params.id)],
  query: ({ entry }) => $fetch<CultivationHistory>(`/api/cultivation/enterprises/${entry.key[1]}`),
})
const fields = {
  issueDescription: '存在问题',
  nextStepSuggestion: '下一步辅导建议',
  organizerOpinion: '承办人意见',
  departmentOpinion: '处室意见',
} as const
</script>

<template>
  <WorkspacePage title="培育与申报" :description="data?.name" mode="scroll" :busy="isLoading">
    <template #actions>
      <Button as-child variant="outline" size="sm"><NuxtLink to="/enterprise-library">企业基础库</NuxtLink></Button>
    </template>
    <SectionCard title="培育原单" description="原单库别仅供回查，当前在库状态和认定资格需另行核实。" body-class="space-y-2 text-sm [overflow-wrap:anywhere]">
      <template #actions>
        <Button variant="outline" size="sm" :disabled="isLoading" @click="refetch()">刷新</Button>
      </template>
      <TableFailureState v-if="error" title="培育记录暂时无法加载" :error="error" :pending="isLoading" :compact="Boolean(data)" :description="data ? undefined : '请重新加载培育记录。'" @retry="refetch()" />
      <p v-if="isLoading && !data">正在读取培育记录…</p>
      <p v-if="data && !data.memberships.length">暂无培育原单</p>
      <div v-for="member in data?.memberships" :key="member.sourceId">
        <span class="font-medium">原单库别 {{ member.libraryCode?.trim() || '未填写' }}</span>
        · 培育批次 {{ member.batch?.trim() || '未填写' }} · 原单 #{{ member.sourceId }}
        <p v-if="member.remark" class="text-muted-foreground whitespace-pre-wrap">{{ member.remark }}</p>
      </div>
    </SectionCard>
    <SectionCard v-if="data" title="申报与辅导" :description="data.latestYear == null ? '暂无明确申报年度' : `最新申报年度 ${data.latestYear} 年`" body-class="divide-y text-sm [overflow-wrap:anywhere]">
      <p v-if="!data.applications.length">暂无申报记录</p>
      <section v-for="item in data.applications" :key="item.sourceId" class="space-y-3 py-4 first:pt-0 last:pb-0">
        <h3 class="font-semibold">{{ item.declareYear == null ? '年度未登记' : item.declareYear + ' 年' }} · 申报 #{{ item.sourceId }}</h3>
        <p v-if="!item.sessions.length" class="text-muted-foreground">本次申报暂无辅导记录</p>
        <div v-for="session in item.sessions" :key="session.sourceId" class="bg-surface-sunken space-y-2 rounded-lg p-3">
          <p class="font-medium">
            {{ session.roundNumber == null ? '轮次未登记' : '第 ' + session.roundNumber + ' 轮' }}
            · {{ session.conductedAt ?? '时间未登记' }} · 辅导 #{{ session.sourceId }}
            <span v-if="session.latestInRound" class="text-primary">本轮最新</span>
          </p>
          <dl class="space-y-1">
            <div v-for="(label, key) in fields" :key="key" class="sm:grid sm:grid-cols-[8rem_1fr]">
              <dt class="text-muted-foreground">{{ label }}</dt>
              <dd class="whitespace-pre-wrap">{{ session[key] ?? '—' }}</dd>
            </div>
          </dl>
        </div>
      </section>
    </SectionCard>
  </WorkspacePage>
</template>
