<script setup lang="ts">
import { computed } from 'vue'
import { CircleAlert, RefreshCw, ShieldAlert } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import { isAuthStatusError } from '#core/lib/auth-redirect'
import { extractForbiddenServerMessage } from '#core/lib/file-content-status'

const props = withDefaults(defineProps<{
  retryLabel?: string
  pendingLabel?: string
  title: string
  compact?: boolean
  pending?: boolean
  summary?: string
  description?: string
  error?: unknown
}>(), { compact: false, pending: false })
defineEmits<{ retry: [] }>()

const isForbidden = computed(() => isAuthStatusError(props.error, 403))
const effectiveTitle = computed(() => {
  if (!isForbidden.value) return props.title
  return /无权|权限/.test(props.title) ? props.title : '当前账号无权查看'
})
const effectiveDescription = computed(() => {
  if (!isForbidden.value) {
    return props.description ?? (props.compact ? '显示的是上次加载的结果。' : '筛选条件已保留，可以重新加载。')
  }
  const serverReason = extractForbiddenServerMessage(props.error)
  const distinctReason = serverReason && serverReason.replace(/[。！？.!?]+$/, '') !== effectiveTitle.value
    ? serverReason
    : null
  const tail = props.description ?? (props.compact ? '已保留上次成功结果，可以重新加载。' : '筛选条件已保留，可以重新加载。')
  if (!distinctReason) return tail
  return `${distinctReason}${/[。！？.!?]$/.test(distinctReason) ? '' : '。'}${tail}`
})
</script>

<template>
  <div
    data-testid="table-failure-state"
    role="status"
    aria-live="polite"
    :aria-busy="pending"
    :data-compact="compact"
    :data-forbidden="isForbidden || undefined"
    :class="[
      compact
        ? (isForbidden ? 'border-b border-warning-border bg-warning-bg/70' : 'border-b bg-muted/20')
        : (isForbidden ? 'bg-warning-bg/40' : ''),
      summary ? 'px-3 py-2' : compact ? 'px-4 py-3' : 'px-4 py-6 sm:px-6 sm:py-8',
    ]"
  >
    <!-- 失败目标、原因和重试在同一组靠左阅读；窄屏图标与标题同行，避免图标独自占行。 -->
    <div class="flex min-w-0" :class="summary ? 'items-start gap-2' : 'flex-col gap-3 sm:flex-row sm:items-start'">
      <div class="flex min-w-0 flex-1 items-start" :class="summary ? 'gap-2' : 'gap-2.5'">
        <ShieldAlert
          v-if="!summary && isForbidden"
          class="text-warning mt-0.5 size-5 shrink-0"
          aria-hidden="true"
        />
        <CircleAlert
          v-else-if="!summary"
          class="text-muted-foreground mt-0.5 size-5 shrink-0"
          aria-hidden="true"
        />
        <div class="min-w-0 flex-1">
          <p class="text-foreground text-sm leading-5 font-medium" data-testid="table-failure-title">{{ effectiveTitle }}</p>
          <details v-if="summary" class="text-muted-foreground text-xs leading-5">
            <summary class="cursor-pointer">{{ summary }}</summary>
            <p class="max-h-24 overflow-auto [overflow-wrap:anywhere]">{{ effectiveDescription }}</p>
          </details>
          <p v-else class="text-muted-foreground mt-1 text-table leading-5">
            {{ effectiveDescription }}
          </p>
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        class="bg-card min-w-24 shrink-0 self-start whitespace-nowrap text-table shadow-none"
        :disabled="pending"
        data-testid="table-retry"
        @click="$emit('retry')"
      >
        <RefreshCw class="size-3.5" :class="pending ? 'animate-spin [animation-timing-function:var(--ease-snap)] motion-reduce:animate-none' : ''" aria-hidden="true" />
        {{ pending ? (pendingLabel ?? '正在重试') : (retryLabel ?? '重新加载') }}
      </Button>
    </div>
  </div>
</template>
