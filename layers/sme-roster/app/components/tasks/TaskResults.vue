<script setup lang="ts">
import type { TaskSummary } from '../../../lib/sme-roster/task-summary'

defineProps<{ data: TaskSummary }>()
const itemStatus: Record<string, string> = { success: '查询成功', no_record: '完整查询无记录', auth_failed: '授权失败', failed: '查询失败', partial: '部分', not_queried: '未查询', complete: '完整' }
</script>

<template>
  <dl v-if="data.export?.counts" class="flex flex-wrap gap-x-6 gap-y-1 text-sm" aria-label="导出口径计数">
    <div class="flex flex-col"><dt class="text-muted-foreground text-xs">有效</dt><dd class="text-lg font-semibold tabular-nums">{{ data.export.counts.eligible }}</dd></div>
    <div class="flex flex-col"><dt class="text-muted-foreground text-xs">待确认</dt><dd class="text-lg font-semibold tabular-nums">{{ data.export.counts.pending }}</dd></div>
    <div class="flex flex-col"><dt class="text-muted-foreground text-xs">排除</dt><dd class="text-lg font-semibold tabular-nums">{{ data.export.counts.excluded }}</dd></div>
  </dl>
  <section v-if="data.snapshot" id="snapshot-result" tabindex="-1" aria-label="快照结果摘要" class="flex min-w-0 flex-col gap-2 text-sm">
    <h3 class="font-medium">采集范围、计数与未完成位置</h3>
    <p>范围：本任务选定公布企业 · {{ data.snapshot.enterprises ?? '未知' }} 家</p>
    <p>三接口请求 {{ data.snapshot.requests ?? '未知' }} 次 · 已确认完整行数 {{ data.snapshot.rows ?? '未知' }} · 未完成 {{ data.snapshot.unfinished ?? '未知' }} 范围</p>
    <p v-for="source in data.snapshot.sources" :key="source.source">{{ source.source }}：请求 {{ source.requests ?? '未知' }} 次 · 取回 {{ source.rows ?? '未知' }} 行 · 失败请求 {{ source.failed ?? '未知' }} · 未完成 {{ source.unfinished ?? '未知' }} 范围</p>
    <p v-if="data.snapshot.unfinished !== 0" class="text-muted-foreground">未完成范围的行数未知，不代表零记录。已取回内容保留，尚未完成全部采集入库。</p>
    <ul aria-label="快照未完成位置" class="flex flex-col gap-2">
      <li v-for="(position, index) in data.snapshot.positions" :key="index" class="break-words">
        企业 #{{ position.enterpriseId ?? '未知' }} · {{ position.source }} · {{ position.rdjb === null ? '全部称号' : ({'1':'创新型中小企业','2':'专精特新中小企业','3':'专精特新小巨人'} as Record<string,string>)[position.rdjb] }} · 第 {{ position.page ?? '未知' }} 页待续 · 行数 {{ position.rows ?? '未知' }}
      </li>
    </ul>
    <p v-if="data.snapshot.truncated">仅展示前 20 个未完成位置，其余仍计入未完成范围。</p>
  </section>
  <template v-if="data.outcome">
    <p class="text-sm" data-testid="task-outcome">
      完整 {{ data.outcome.complete }} · 部分 {{ data.outcome.partial }} ·
      查询失败 {{ data.outcome.failed }} · 未查询 {{ data.outcome.notQueried }}
       · 未完成范围 {{ data.outcome.unfinished }}
    </p>
    <p v-if="data.kind === 'platform-query-batch'" class="text-muted-foreground text-sm">
      以上是平台取回的<b>完整性</b>（执行 {{ data.outcome.attempt }} / 10 次），不是业务判断结论；取回事实仅保存在任务结果中，不代表正式入库。
    </p>
  </template>

  <ul v-if="data.items?.length" class="flex flex-col gap-3 text-sm" aria-label="平台逐项范围">
    <li v-for="item in data.items" :key="item.id" class="flex flex-col gap-1">
      <span class="break-all font-mono text-xs">{{ item.id }}</span>
      <span>{{ itemStatus[item.status] ?? item.status }} · 完整性：{{ itemStatus[item.completeness] ?? item.completeness }}</span>
      <span v-for="(position, index) in item.positions" :key="index" class="text-muted-foreground">未完成：{{ position.source }} / {{ position.rdjb ?? '全部称号' }} / 第 {{ position.page }} 页</span>
    </li>
  </ul>
</template>
