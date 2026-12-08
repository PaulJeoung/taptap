<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import InputText from 'primevue/inputtext'
import MultiSelect from 'primevue/multiselect'
import DatePicker from 'primevue/datepicker'
import ToggleSwitch from 'primevue/toggleswitch'
import Button from 'primevue/button'
import IconField from 'primevue/iconfield'
import InputIcon from 'primevue/inputicon'
import type { Transaction } from '@core/types'
import { matchKey } from '@core/categorize'
import { toCsv, TX_COLUMNS } from '@core/csv'
import { useData } from '@/stores/data'
import { useIsDesktop } from '@/composables/useBreakpoint'
import CategoryTag from '@/components/CategoryTag.vue'
import TxTimeline from '@/components/TxTimeline.vue'
import TxEditDialog from '@/components/TxEditDialog.vue'
import ManualTxDialog from '@/components/ManualTxDialog.vue'
import { num, won } from '@/utils/format'

const data = useData()
const isDesktop = useIsDesktop()
const q = ref('')
const cats = ref<string[]>([])
const dates = ref<Date[] | null>(null)
const showCancelled = ref(false)
const editing = ref<Transaction | null>(null)
const adding = ref(false)

watch(dates, (d) => d?.[0] && data.ensureFrom(ymd(d[0])))

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const filtered = computed(() => {
  const key = matchKey(q.value)
  const [f, t] = dates.value ?? []
  const from = f ? ymd(f) : null
  const to = t ? ymd(t) : from
  return data.transactions.filter(
    (x) =>
      (showCancelled.value || x.status === 'approved') &&
      (!key || matchKey(x.merchant_raw).includes(key) || matchKey(x.memo).includes(key) || x.tags.some((g) => matchKey(g).includes(key))) &&
      (cats.value.length === 0 || cats.value.includes(x.category_id)) &&
      (!from || x.approved_date >= from) &&
      (!to || x.approved_date <= to),
  )
})
const total = computed(() => filtered.value.filter((t) => t.status === 'approved').reduce((s, t) => s + t.amount, 0))

function reset() {
  q.value = ''
  cats.value = []
  dates.value = null
  showCancelled.value = false
}

function downloadCsv() {
  const blob = new Blob([toCsv(filtered.value, TX_COLUMNS)], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `transactions_filtered_${data.today}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1 v-if="isDesktop">거래내역</h1>
        <span class="muted small">{{ filtered.length }}건 · 합계 {{ won(total) }}</span>
      </div>
      <div class="row">
        <Button label="직접 추가" icon="pi pi-plus" size="small" @click="adding = true" />
        <Button v-if="isDesktop" label="현재 목록 CSV" icon="pi pi-download" severity="secondary" size="small" @click="downloadCsv" />
      </div>
    </div>

    <div class="card filters">
      <IconField class="f-search">
        <InputIcon class="pi pi-search" />
        <InputText v-model="q" placeholder="가맹점·메모·태그 검색" style="width: 100%" />
      </IconField>
      <MultiSelect v-model="cats" :options="data.sortedCategories" option-label="name" option-value="id" placeholder="업종 전체" :max-selected-labels="2" class="f-item" />
      <DatePicker v-model="dates" selection-mode="range" date-format="yy-mm-dd" placeholder="기간 전체" show-button-bar :manual-input="false" class="f-item" />
      <label class="row small"><ToggleSwitch v-model="showCancelled" /> 취소 포함</label>
      <Button label="초기화" text size="small" @click="reset" />
    </div>

    <div v-if="isDesktop" class="card" style="padding: 0">
      <DataTable
        :value="filtered"
        paginator
        :rows="20"
        :rows-per-page-options="[20, 50, 100]"
        sort-field="approved_at"
        :sort-order="-1"
        size="small"
        row-hover
        class="clickable"
        @row-click="(e) => (editing = e.data as Transaction)"
      >
        <template #empty><div class="empty">조건에 맞는 거래가 없어요.</div></template>
        <Column field="approved_at" header="승인일시" sortable style="width: 150px">
          <template #body="{ data: t }"><span class="num">{{ t.approved_date }} {{ t.approved_time.slice(0, 5) }}</span></template>
        </Column>
        <Column field="merchant_norm" header="가맹점" sortable>
          <template #body="{ data: t }">
            <span :class="{ 'line-through muted': t.status === 'cancelled' }">{{ t.merchant_raw }}</span>
            <span v-if="t.status === 'cancelled'" class="danger small"> 취소</span>
            <div v-if="t.memo || t.tags.length" class="muted small">{{ [t.memo, ...t.tags.map((g: string) => '#' + g)].filter(Boolean).join(' ') }}</div>
          </template>
        </Column>
        <Column field="category_id" header="업종" sortable style="width: 140px">
          <template #body="{ data: t }"><CategoryTag :id="t.category_id" small /><i v-if="t.category_source === 'manual'" class="pi pi-user muted" style="font-size: 10px; margin-left: 4px" title="직접 지정" /></template>
        </Column>
        <Column field="amount" header="금액" sortable style="width: 120px">
          <template #body="{ data: t }"><div class="right num">{{ num(t.amount) }}</div></template>
        </Column>
        <Column header="결제수단" style="width: 130px">
          <template #body="{ data: t }">
            <span class="small muted">{{ data.source(t.source_id)?.name ?? '-' }}</span>
            <i v-if="t.origin === 'ledger'" class="pi pi-user small muted" style="margin-left: 4px" title="개인 가계부에서 올라온 거래" />
          </template>
        </Column>
        <Column header="할부" style="width: 80px">
          <template #body="{ data: t }"><span class="muted small">{{ t.installment_months > 1 ? `${t.installment_months}개월` : '일시불' }}</span></template>
        </Column>
        <Column field="settle_date" header="결제일" sortable style="width: 110px">
          <template #body="{ data: t }"><span class="muted small num">{{ t.settle_date ?? '미정' }}</span></template>
        </Column>
      </DataTable>
    </div>
    <div v-else class="card">
      <TxTimeline :txs="filtered" @select="(t) => (editing = t)" />
    </div>

    <TxEditDialog :tx="editing" @close="editing = null" />
    <ManualTxDialog :visible="adding" @close="adding = false" />
  </div>
</template>

<style scoped>
.filters { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.f-search { flex: 1 1 220px; }
.f-item { flex: 0 1 220px; min-width: 160px; }
.line-through { text-decoration: line-through; }
@media (max-width: 1023px) {
  .f-item { flex: 1 1 45%; }
}
</style>
