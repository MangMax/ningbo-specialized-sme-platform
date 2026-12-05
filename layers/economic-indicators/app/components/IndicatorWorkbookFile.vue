<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Field, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { Button } from '#core/app/components/ui/button'
import TablePagination from '#core/app/components/TablePagination.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import IndicatorWorkbookSelect from '../components/IndicatorWorkbookSelect.vue'

defineProps<{ disabled: boolean; selected: string }>()
const emit = defineEmits<{ select: [id: string] }>()
const query = ref('')
const options = ref<{ label: string; value: string }[]>([])
const selectedLabel = ref<string>()
function select(id: string) {
  selectedLabel.value = options.value.find(o => o.value === id)?.label
  emit('select', id)
}
const pending = ref(false)
const failed = ref(false)
const total = ref(0)
const page = ref(1)
const pageSize = ref(25)
let requested = { page: 1, limit: 25, term: '' }
async function search(nextPage = 1, limit = pageSize.value, term = query.value.trim()) {
  requested = { page: nextPage, limit, term }
  pending.value = true
  failed.value = false
  try {
    const result = await $fetch<{ total: number; rows: { id: number; displayName: string; filename: string }[] }>('/api/files', { query: { indicatorWorkbook: 'xlsx', q: term, page: nextPage, pageSize: limit } })
    total.value = result.total
    page.value = nextPage
    pageSize.value = limit
    options.value = result.rows.map(r => ({ label: r.displayName + ' · #' + r.id, value: String(r.id) }))
  } catch { failed.value = true } finally { pending.value = false }
}
onMounted(search)
</script>
<template>
  <div class="grid gap-3">
    <form class="flex items-end gap-2" @submit.prevent="search()">
      <Field><FieldLabel for="book-term">文件库检索</FieldLabel><Input id="book-term" v-model="query" :disabled="pending || disabled" /></Field>
      <Button variant="outline" :disabled="pending || disabled">查询</Button>
    </form>
    <TableFailureState v-if="failed" compact title="文件检索失败" @retry="search(requested.page, requested.limit, requested.term)" />
    <IndicatorWorkbookSelect :model-value="selected" :options="options" :selected-label="selectedLabel" placeholder="选择 XLSX 原件" ariaLabel="选择 XLSX 原件" :disabled="pending || disabled" @update:model-value="select" />
    <TablePagination v-if="total > 25 || pageSize !== 25" :total="total" :page="page" :page-size="pageSize" :loading="pending || disabled" unit="份工作簿" @update:page="p => search(p, pageSize, requested.term)" @update:page-size="n => search(1, n, requested.term)" />
    <p v-if="!pending && !failed && !options.length" class="text-sm text-muted-foreground">未找到 XLSX 工作簿，请核对文件名或先在文件库上传原件。</p>
  </div>
</template>
