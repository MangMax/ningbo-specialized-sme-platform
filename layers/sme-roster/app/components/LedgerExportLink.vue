<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { ExternalLink } from '@lucide/vue'
import { Button } from '#core/app/components/ui/button'
import { LEDGER_EXPORT_LABEL } from '#sme-roster/lib/roster/ledger-view'
import { fetchProtectedAppResource } from '#core/lib/admin-auth-client'

const props = defineProps<{ href: string }>()
const busy = ref(false)
const failed = ref(false)
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())

async function download() {
  if (busy.value) return
  busy.value = true
  try {
    const response = await fetchProtectedAppResource(props.href, { signal: controller.signal })
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
      throw new Error('Workbook unavailable')
    }
    const encodedName = response.headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
    const filename = encodedName ? decodeURIComponent(encodedName) : 'roster-enterprises.xlsx'
    const blob = await response.blob()
    if (controller.signal.aborted) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    failed.value = false
  } catch {
    if (!controller.signal.aborted) failed.value = true
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <p v-if="failed" role="alert" class="text-destructive text-table">导出失败，已保留当前筛选。</p>
  <Button as-child variant="outline" size="sm">
    <a :href="href" :aria-disabled="busy" :aria-busy="busy" @click.exact.prevent="download">
      <ExternalLink class="size-3.5" aria-hidden="true" />{{ busy ? '正在导出…' : failed ? '重试导出' : LEDGER_EXPORT_LABEL }}
    </a>
  </Button>
</template>
