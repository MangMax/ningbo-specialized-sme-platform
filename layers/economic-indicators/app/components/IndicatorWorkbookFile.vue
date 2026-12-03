<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Field, FieldLabel } from '#core/app/components/ui/field'
import { Input } from '#core/app/components/ui/input'
import { Button } from '#core/app/components/ui/button'
import TablePagination from '#core/app/components/TablePagination.vue'
import TableFailureState from '#core/app/components/TableFailureState.vue'
import SingleSelectFilter from '#core/app/components/SingleSelectFilter.vue'

defineProps<{ disabled: boolean; selected: string }>()
const emit = defineEmits<{ select: [id: string] }>()
const query = ref('.xlsx')
const options = ref<{ label: string; value: string }[]>([])
const pending = ref(false)
const failed = ref(false)
const total = ref(0)
const page = ref(1)
const pageSize = ref(25)
let requested = { page: 1, limit: 25, term: '.xlsx' }
async function search(nextPage = 1, limit = pageSize.value, term = query.value.trim()) {
  requested = { page: nextPage, limit, term }
  pending.value = true
  failed.value = false
  try {
    const result = await $fetch<{ total: number; rows: { id: number; displayName: string; filename: string }[] }>('/api/files', { query: { q: term, page: nextPage, pageSize: limit } })
    total.value = result.total
    page.value = nextPage
    pageSize.value = limit
    options.value = result.rows.filter(r => /\.xlsx$/i.test(r.filename)).map(r => ({ label: r.displayName + ' · #' + r.id, value: String(r.id) }))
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
    <SingleSelectFilter :model-value="selected" :options="options" placeholder="选择 XLSX 原件" ariaLabel="选择 XLSX 原件" :disabled="pending || disabled" @update:model-value="emit('select', $event === 'all' ? '' : $event)" />
    <TablePagination v-if="total > pageSize" :total="total" :page="page" :page-size="pageSize" :loading="pending || disabled" unit="份文件" @update:page="p => search(p, pageSize, requested.term)" @update:page-size="n => search(1, n, requested.term)" />
    <p v-if="!pending && !failed && !options.length" class="text-sm text-muted-foreground">本页没有 XLSX 工作簿，请核对文件名或先在文件库上传原件。</p>
  </div>
</template>
