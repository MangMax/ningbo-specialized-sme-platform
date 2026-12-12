<script setup lang="ts">
import type { TaskSummary } from '#core/lib/task-center'

defineProps<{ task: TaskSummary; dated: (iso: string | null | undefined) => string }>()
</script>

<template>
  <section
    v-if="task.legacyPull"
    aria-label="旧源同步结果"
    data-testid="legacy-pull-summary"
    class="border-border bg-surface-sunken/50 flex min-w-0 flex-col gap-3 rounded-lg border p-3.5 text-sm"
  >
    <p class="text-muted-foreground text-xs leading-relaxed">
      {{ task.legacyPull.scheduled ? '定时服务发起' : '管理员手动发起' }}{{ task.legacyPull.reopened ? ' · 管理员已重试' : '' }}
      · 最近成功同步：{{ task.legacyPull.lastSuccessAt ? dated(task.legacyPull.lastSuccessAt) : '暂无' }}
    </p>
    <div v-if="task.state === 'done' && task.legacyEnterprisePull" class="flex flex-col gap-1">
      <p class="text-foreground font-medium">
        {{ task.legacyEnterprisePull.updated === 0
          ? '同步已完成，本次无企业资料变更。'
          : task.legacyPull.reopened
            ? `同步已完成，累计更新企业资料 ${task.legacyEnterprisePull.updated} 次。`
            : `同步已完成，共更新 ${task.legacyEnterprisePull.updated} 家企业基本资料。` }}
      </p>
      <p v-if="task.legacyEnterprisePull.updated === 0" class="text-muted-foreground text-xs leading-relaxed">
        <template v-if="task.legacyEnterprisePull.pending > 0 || task.legacyEnterprisePull.fieldIssues > 0">
          {{ [
            task.legacyEnterprisePull.pending > 0 ? `${task.legacyEnterprisePull.pending} 条源记录身份待核` : '',
            task.legacyEnterprisePull.fieldIssues > 0 ? `${task.legacyEnterprisePull.fieldIssues} 家企业存在资料异常（已保留本地原值）` : '',
          ].filter(Boolean).join('，') }}。
        </template>
        <template v-else>全部匹配企业的已核准基本资料均与旧源一致。</template>
      </p>
    </div>

    <div
      v-else-if="(task.state === 'failed' || task.state === 'cancelled') && task.legacyEnterprisePull"
      class="border-warning-border bg-warning-bg text-warning rounded-md border px-3 py-2 text-xs leading-relaxed"
    >
      任务已{{ task.state === 'cancelled' ? '取消' : '中断' }}，以下已提交批次仍保留在企业基础库（不回滚）。
    </div>

    <p v-else-if="task.state === 'failed' || task.state === 'cancelled'" class="text-muted-foreground text-xs leading-relaxed">
      任务在提交任何批次前已{{ task.state === 'cancelled' ? '取消' : '失败' }}，企业基础库未发生变更。
    </p>

    <dl v-if="task.legacyEnterprisePull" class="grid grid-cols-2 gap-x-4 gap-y-2.5">
      <div class="flex flex-col gap-0.5">
        <dt class="text-muted-foreground text-xs">已处理源记录</dt>
        <dd class="text-foreground font-medium tabular-nums">
          {{ task.progress.total === null ? `${task.progress.done} 条` : `${task.progress.done} / ${task.progress.total} 条` }}
        </dd>
      </div>
      <div class="flex flex-col gap-0.5">
        <dt class="text-muted-foreground text-xs">{{ task.legacyPull.reopened ? '累计更新' : '更新企业' }}</dt>
        <dd class="text-foreground font-semibold tabular-nums">{{ task.legacyEnterprisePull.updated }} {{ task.legacyPull.reopened ? '次' : '家' }}</dd>
      </div>
      <div class="flex flex-col gap-0.5">
        <dt class="text-muted-foreground text-xs">身份待核</dt>
        <dd class="text-foreground tabular-nums">{{ task.legacyEnterprisePull.pending }} 条</dd>
      </div>
      <div class="flex flex-col gap-0.5">
        <dt class="text-muted-foreground text-xs">资料异常</dt>
        <dd class="tabular-nums" :class="task.legacyEnterprisePull.fieldIssues > 0 ? 'text-warning font-medium' : 'text-foreground'">
          {{ task.legacyEnterprisePull.fieldIssues }} 家
        </dd>
      </div>
    </dl>

    <div v-if="task.legacyEnterprisePull" class="border-border-secondary flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs">
      <span class="text-muted-foreground">
        最后提交时间：<time :datetime="task.legacyEnterprisePull.committedAt" class="text-foreground tabular-nums">{{ dated(task.legacyEnterprisePull.committedAt) }}</time>
      </span>
      <NuxtLink to="/enterprise-library" class="text-primary font-medium underline underline-offset-4">
        前往企业基础库查看
      </NuxtLink>
    </div>
  </section>
</template>
