<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import SelectButton from 'primevue/selectbutton'
import Select from 'primevue/select'
import Chart from 'primevue/chart'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Message from 'primevue/message'
import type { Transaction } from '@core/types'
import { budgetStatus, byCategory, byDay, detectRecurring, filterRange, periodRange, topMerchants } from '@core/aggregate'
import { addDays, diffDays, DOW_KO } from '@core/dateUtil'
import { useData } from '@/stores/data'
import { useIsDesktop } from '@/composables/useBreakpoint'
import { useChartTheme } from '@/composables/useChartTheme'
import { usePeriod, VIEW_OPTIONS, type ViewKind } from '@/composables/usePeriod'
import KpiCard from '@/components/KpiCard.vue'
import CategoryDonut from '@/components/CategoryDonut.vue'
import CategoryTag from '@/components/CategoryTag.vue'
import TxTimeline from '@/components/TxTimeline.vue'
import TxEditDialog from '@/components/TxEditDialog.vue'
import { manwon, num, pct, shortDate, signedPct, won } from '@/utils/format'

const data = useData()
const router = useRouter()
const isDesktop = useIsDesktop()
const theme = useChartTheme()
const kind = ref<ViewKind>('month')
const p = usePeriod(kind)
const editing = ref<Transaction | null>(null)

const cats = computed(() => byCategory(p.txs.value))
const recent = computed(() => p.txs.value.slice(0, 8))
const top = computed(() => topMerchants(p.txs.value, 5))

const monthTxs = computed(() => filterRange(data.transactions, periodRange('month', data.today)))
const budgets = computed(() => budgetStatus(data.categories, monthTxs.value).filter((b) => b.budget > 0))
const budgetTotal = computed(() => budgets.value.reduce((s, b) => s + b.budget, 0))
const monthSpent = computed(() => monthTxs.value.reduce((s, t) => s + t.amount, 0))
const overBudgets = computed(() => budgets.value.filter((b) => b.over))
const recurring = computed(() => detectRecurring(data.transactions))
const recurringTotal = computed(() => recurring.value.reduce((s, r) => s + r.avgAmount, 0))

const dailyChart = computed(() => {
  const { from, to } = p.range.value
  const n = Math.min(diffDays(from, to) + 1, 120)
  const days = Array.from({ length: n }, (_, i) => addDays(from, i))
  const m = byDay(p.txs.value)
  return {
    labels: days.map((d) => (n <= 7 ? `${shortDate(d)}` : String(Number(d.slice(8))))),
    datasets: [{ data: days.map((d) => m[d] ?? 0), backgroundColor: theme.value.primary, borderRadius: 4, maxBarThickness: 18 }],
  }
})

const weekChart = computed(() => {
  const r = periodRange('week', data.today)
  const m = byDay(filterRange(data.transactions, r))
  const days = Array.from({ length: 7 }, (_, i) => addDays(r.from, i))
  return {
    labels: DOW_KO,
    datasets: [{ data: days.map((d) => m[d] ?? 0), backgroundColor: theme.value.primary, borderRadius: 4, maxBarThickness: 22 }],
  }
})

const barOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c: { raw: unknown }) => `${num(Number(c.raw))}원` } } },
  scales: {
    x: { grid: { display: false }, ticks: { color: theme.value.text, autoSkip: true, maxRotation: 0 } },
    y: { grid: { color: theme.value.grid }, border: { display: false }, ticks: { color: theme.value.text, callback: (v: number | string) => manwon(Number(v)) } },
  },
}))

const totalSub = computed(() => `${p.prevLabel.value} 대비 ${signedPct(p.changeRatio.value)}`)
const changeClass = computed(() => (p.changeRatio.value === null ? '' : p.changeRatio.value > 0 ? 'danger' : 'success'))
</script>

<template>
  <div v-if="data.loaded && data.transactions.length === 0" class="card empty">
    <h2 style="margin-bottom: 8px">카드 이용내역을 가져와 주세요</h2>
    <p>삼성카드에서 내려받은 엑셀 파일을 올리면 자동으로 정리돼요. 날짜가 겹쳐도 중복 없이 합쳐집니다.</p>
    <Button label="엑셀 가져오기" icon="pi pi-upload" @click="router.push('/import')" />
  </div>

  <!-- 데스크탑: 목업 A -->
  <div v-else-if="isDesktop" class="page">
    <div class="page-head">
      <div>
        <h1>대시보드</h1>
        <span class="muted small">{{ p.label.value }}</span>
      </div>
      <div class="row">
        <Select v-if="kind === 'billing'" v-model="p.billingPick.value" :options="p.billingOptions.value" option-label="label" option-value="value" :placeholder="p.label.value" size="small" />
        <SelectButton v-model="kind" :options="VIEW_OPTIONS" option-label="label" option-value="value" :allow-empty="false" />
      </div>
    </div>

    <div class="kpis">
      <KpiCard label="사용 금액" icon="pi pi-wallet" :value="won(p.total.value)" :sub="totalSub" :sub-class="changeClass" />
      <KpiCard label="건수 · 건당 평균" icon="pi pi-receipt" :value="`${p.txs.value.length}건`" :sub="`평균 ${won(p.txs.value.length ? p.total.value / p.txs.value.length : 0)}`" />
      <KpiCard
        v-if="p.summary.value"
        label="일평균 · 기간말 예상"
        icon="pi pi-chart-line"
        :value="won(p.summary.value.dailyAvg)"
        :sub="p.summary.value.forecast !== null ? `예상 ${won(p.summary.value.forecast)}` : '기간 종료'"
      />
      <KpiCard
        label="결제 예정"
        icon="pi pi-calendar-clock"
        :value="won(p.upcomingBill.value.total)"
        :sub="p.upcomingBill.value.next ? `다음 결제일 ${p.upcomingBill.value.next}` : '결제일 미정 포함'"
      />
      <KpiCard
        v-if="budgetTotal > 0"
        label="이번달 예산"
        icon="pi pi-flag"
        :value="pct(monthSpent / budgetTotal)"
        :sub="`${won(monthSpent)} / ${won(budgetTotal)}`"
        :sub-class="monthSpent > budgetTotal ? 'danger' : ''"
      />
      <KpiCard v-else label="정기결제(월)" icon="pi pi-replay" :value="won(recurringTotal)" :sub="`${recurring.length}건 감지`" />
    </div>

    <Message v-for="b in overBudgets" :key="b.category_id" severity="warn" :closable="false">
      {{ data.cat(b.category_id).name }} 지출이 이번달 예산의 {{ pct(b.ratio) }}예요 ({{ won(b.spent) }} / {{ won(b.budget) }})
    </Message>

    <div class="grid" style="grid-template-columns: minmax(0, 1fr) minmax(0, 1.7fr)">
      <div class="card">
        <div class="card-title"><h2>업종별</h2><RouterLink to="/analysis" class="small muted">분석 보기</RouterLink></div>
        <CategoryDonut :items="cats" />
      </div>
      <div class="card">
        <div class="card-title"><h2>일별 사용액</h2></div>
        <div class="chart-box" style="height: 300px"><Chart type="bar" :data="dailyChart" :options="barOptions" style="height: 100%" /></div>
      </div>
    </div>

    <div class="grid" style="grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr)">
      <div class="card">
        <div class="card-title"><h2>최근 거래</h2><RouterLink to="/transactions" class="small muted">전체 보기</RouterLink></div>
        <DataTable :value="recent" size="small" row-hover class="clickable" @row-click="(e) => (editing = e.data as Transaction)">
          <Column header="일시" style="width: 120px">
            <template #body="{ data: t }"><span class="muted num">{{ shortDate(t.approved_date) }} {{ t.approved_time.slice(0, 5) }}</span></template>
          </Column>
          <Column field="merchant_norm" header="가맹점" />
          <Column header="업종" style="width: 130px"><template #body="{ data: t }"><CategoryTag :id="t.category_id" small /></template></Column>
          <Column header="금액" style="width: 110px; text-align: right">
            <template #body="{ data: t }"><div class="right num">{{ num(t.amount) }}</div></template>
          </Column>
        </DataTable>
      </div>
      <div class="card">
        <div class="card-title"><h2>많이 쓴 곳</h2></div>
        <div v-for="(m, i) in top" :key="m.merchant" class="list-row">
          <span class="muted num" style="width: 16px">{{ i + 1 }}</span>
          <div style="flex: 1; min-width: 0">
            <div style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{{ m.merchant }}</div>
            <div class="muted small">{{ m.count }}회 · {{ data.cat(m.category_id).name }}</div>
          </div>
          <span class="num">{{ num(m.total) }}</span>
        </div>
        <div v-if="top.length === 0" class="empty">데이터 없음</div>
      </div>
    </div>
  </div>

  <!-- 모바일·태블릿: 목업 C -->
  <div v-else class="page">
    <SelectButton v-model="kind" :options="VIEW_OPTIONS" option-label="label" option-value="value" :allow-empty="false" size="small" class="seg" />
    <Select v-if="kind === 'billing'" v-model="p.billingPick.value" :options="p.billingOptions.value" option-label="label" option-value="value" :placeholder="p.label.value" size="small" />
    <div class="card">
      <div class="muted small">{{ p.label.value }} 쓴 돈</div>
      <div class="num" style="font-size: 28px; font-weight: 800; margin: 2px 0">{{ won(p.total.value) }}</div>
      <div class="small" :class="changeClass">{{ totalSub }}</div>
      <div v-if="budgetTotal > 0" class="small muted">이번달 예산 {{ pct(monthSpent / budgetTotal) }} 사용</div>
      <div class="stack">
        <span v-for="c in cats.slice(0, 6)" :key="c.category_id" :style="{ width: c.ratio * 100 + '%', background: data.cat(c.category_id).color }" />
      </div>
      <div class="stack-legend">
        <span v-for="c in cats.slice(0, 4)" :key="c.category_id"><span class="dot" :style="{ background: data.cat(c.category_id).color }" /> {{ data.cat(c.category_id).name }} {{ manwon(c.total) }}</span>
      </div>
    </div>
    <div class="card">
      <div class="card-title"><h3>이번주</h3><span class="muted small">결제 예정 {{ won(p.upcomingBill.value.total) }}</span></div>
      <div class="chart-box" style="height: 140px"><Chart type="bar" :data="weekChart" :options="barOptions" style="height: 100%" /></div>
    </div>
    <Message v-for="b in overBudgets" :key="b.category_id" severity="warn" :closable="false" size="small">
      {{ data.cat(b.category_id).name }} 지출이 예산의 {{ pct(b.ratio) }}예요
    </Message>
    <div class="card">
      <div class="card-title"><h3>거래</h3><RouterLink to="/transactions" class="small muted">전체</RouterLink></div>
      <TxTimeline :txs="p.txs.value" :limit="30" @select="(t) => (editing = t)" />
    </div>
  </div>

  <TxEditDialog :tx="editing" @close="editing = null" />
</template>

<style scoped>
.seg { width: 100%; display: flex; }
.seg :deep(.p-togglebutton) { flex: 1; }
.stack { display: flex; gap: 2px; height: 10px; border-radius: 5px; overflow: hidden; margin-top: 14px; background: var(--p-content-hover-background); }
.stack-legend { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; margin-top: 8px; font-size: 12px; color: var(--p-text-muted-color); }
</style>
