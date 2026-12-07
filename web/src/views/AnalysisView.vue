<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import SelectButton from 'primevue/selectbutton'
import Button from 'primevue/button'
import Chart from 'primevue/chart'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Tag from 'primevue/tag'
import {
  billingSummary, byCategory, byDow, byHour, byMonth, detectRecurring, filterRange, installmentStatus,
  summarize, topMerchants, type PeriodKind,
} from '@core/aggregate'
import { addDays, addMonths, DOW_KO } from '@core/dateUtil'
import { useData } from '@/stores/data'
import { useChartTheme } from '@/composables/useChartTheme'
import KpiCard from '@/components/KpiCard.vue'
import CategoryDonut from '@/components/CategoryDonut.vue'
import { manwon, num, signedPct, won } from '@/utils/format'

const data = useData()
const theme = useChartTheme()
const kind = ref<PeriodKind>('month')
const refDate = ref(data.today)
watch(() => data.today, (t) => (refDate.value = t))

const KINDS = [
  { label: '주', value: 'week' },
  { label: '월', value: 'month' },
  { label: '분기', value: 'quarter' },
  { label: '연', value: 'year' },
]
const PREV = { week: '전주', month: '전월', quarter: '전 분기', year: '전년' }

function move(n: number) {
  const k = kind.value
  refDate.value = k === 'week' ? addDays(refDate.value, 7 * n) : addMonths(refDate.value, n * (k === 'month' ? 1 : k === 'quarter' ? 3 : 12))
}

const s = computed(() => summarize(data.transactions, kind.value, refDate.value))
// 화면에서 1년보다 이전 기간을 보면 그 구간만 추가로 불러옴 (12개월 추이 포함)
watch(
  () => [s.value.range.from, addMonths(`${refDate.value.slice(0, 7)}-01`, -11)],
  ([a, b]) => data.ensureFrom(a < b ? a : b),
  { immediate: true },
)
const txs = computed(() => filterRange(data.transactions, s.value.range))
const cats = computed(() => byCategory(txs.value))
const topAmt = computed(() => topMerchants(txs.value, 10, 'total'))
const topCnt = computed(() => topMerchants(txs.value, 10, 'count'))
const recurring = computed(() => detectRecurring(data.transactions))
const installments = computed(() => installmentStatus(data.transactions, data.today))
const bills = computed(() => billingSummary(data.transactions).slice(0, 6))

const tick = computed(() => ({ color: theme.value.text }))
const opts = (horizontal = false) => ({
  responsive: true,
  maintainAspectRatio: false,
  indexAxis: horizontal ? 'y' : 'x',
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c: { raw: unknown }) => `${num(Number(c.raw))}원` } } },
  scales: {
    [horizontal ? 'y' : 'x']: { grid: { display: false }, ticks: tick.value },
    [horizontal ? 'x' : 'y']: { grid: { color: theme.value.grid }, border: { display: false }, ticks: { ...tick.value, callback: (v: number | string) => manwon(Number(v)) } },
  },
})
const bar = (labels: string[], values: number[], colors?: string[]) => ({
  labels,
  datasets: [{ data: values, backgroundColor: colors ?? theme.value.primary, borderRadius: 4, maxBarThickness: 22 }],
})

const monthTrend = computed(() => {
  const m = byMonth(data.transactions)
  const keys = Array.from({ length: 12 }, (_, i) => addMonths(`${refDate.value.slice(0, 7)}-01`, i - 11).slice(0, 7))
  return bar(keys.map((k) => `${Number(k.slice(5))}월`), keys.map((k) => m[k] ?? 0))
})
const catBar = computed(() =>
  bar(cats.value.map((c) => data.cat(c.category_id).name), cats.value.map((c) => c.total), cats.value.map((c) => data.cat(c.category_id).color)),
)
const dowBar = computed(() => bar(DOW_KO, byDow(txs.value)))
const hourBar = computed(() => bar(Array.from({ length: 24 }, (_, i) => `${i}시`), byHour(txs.value)))
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="row">
        <Button icon="pi pi-chevron-left" text rounded aria-label="이전 기간" @click="move(-1)" />
        <div>
          <h1>분석</h1>
          <span class="muted small num">{{ s.range.from }} ~ {{ s.range.to }}</span>
        </div>
        <Button icon="pi pi-chevron-right" text rounded aria-label="다음 기간" @click="move(1)" />
        <Button label="오늘" text size="small" @click="refDate = data.today" />
      </div>
      <SelectButton v-model="kind" :options="KINDS" option-label="label" option-value="value" :allow-empty="false" />
    </div>

    <div class="kpis">
      <KpiCard label="사용 금액" :value="won(s.total)" :sub="`${PREV[kind]} 같은 기간 대비 ${signedPct(s.changeRatio)}`" :sub-class="s.changeRatio === null ? '' : s.changeRatio > 0 ? 'danger' : 'success'" />
      <KpiCard label="건수 · 건당 평균" :value="`${s.count}건`" :sub="`평균 ${won(s.avg)}`" />
      <KpiCard label="일평균" :value="won(s.dailyAvg)" :sub="s.forecast !== null ? `기간말 예상 ${won(s.forecast)}` : `${PREV[kind]} 같은 기간 ${won(s.prevTotal)}`" />
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-title"><h2>업종 비중</h2></div>
        <CategoryDonut :items="cats" :height="200" />
      </div>
      <div class="card">
        <div class="card-title"><h2>업종별 금액</h2></div>
        <div class="chart-box" :style="{ height: Math.max(200, cats.length * 32 + 40) + 'px' }"><Chart type="bar" :data="catBar" :options="opts(true)" style="height: 100%" /></div>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><h2>최근 12개월 추이</h2></div>
      <div class="chart-box" style="height: 240px"><Chart type="bar" :data="monthTrend" :options="opts()" style="height: 100%" /></div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-title"><h2>요일별</h2></div>
        <div class="chart-box" style="height: 200px"><Chart type="bar" :data="dowBar" :options="opts()" style="height: 100%" /></div>
      </div>
      <div class="card">
        <div class="card-title"><h2>시간대별</h2></div>
        <div class="chart-box" style="height: 200px"><Chart type="bar" :data="hourBar" :options="opts()" style="height: 100%" /></div>
      </div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-title"><h2>많이 쓴 곳 TOP 10</h2></div>
        <DataTable :value="topAmt" size="small">
          <Column field="merchant" header="가맹점" />
          <Column header="횟수" style="width: 60px"><template #body="{ data: m }"><span class="muted">{{ m.count }}</span></template></Column>
          <Column header="금액" style="width: 110px"><template #body="{ data: m }"><div class="right num">{{ num(m.total) }}</div></template></Column>
        </DataTable>
      </div>
      <div class="card">
        <div class="card-title"><h2>자주 간 곳 TOP 10</h2></div>
        <DataTable :value="topCnt" size="small">
          <Column field="merchant" header="가맹점" />
          <Column header="횟수" style="width: 60px"><template #body="{ data: m }">{{ m.count }}회</template></Column>
          <Column header="금액" style="width: 110px"><template #body="{ data: m }"><div class="right num muted">{{ num(m.total) }}</div></template></Column>
        </DataTable>
      </div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-title"><h2>정기결제</h2><span class="muted small">월 {{ won(recurring.reduce((a, r) => a + r.avgAmount, 0)) }}</span></div>
        <div v-if="recurring.length === 0" class="empty">감지된 정기결제가 없어요.</div>
        <div v-for="r in recurring" :key="r.merchant" class="list-row">
          <div style="flex: 1; min-width: 0">
            <div>{{ r.merchant }}</div>
            <div class="muted small">매월 {{ r.typicalDay }}일경 · {{ r.months }}개월 · 최근 {{ r.lastDate }}</div>
          </div>
          <Tag :value="r.source === 'pattern' ? '반복 감지' : '구독 업종'" :severity="r.source === 'pattern' ? 'info' : 'secondary'" />
          <span class="num" style="min-width: 80px; text-align: right">{{ num(r.avgAmount) }}</span>
        </div>
      </div>
      <div class="card">
        <div class="card-title"><h2>결제일별 청구</h2></div>
        <div v-for="b in bills" :key="b.settle_date" class="list-row">
          <span style="flex: 1">{{ b.settle_date === 'pending' ? '결제일 미정' : b.settle_date }}</span>
          <span class="muted small">{{ b.count }}건</span>
          <span class="num" style="min-width: 100px; text-align: right">{{ num(b.total) }}</span>
        </div>
        <div v-if="bills.length === 0" class="empty">데이터 없음</div>
        <div class="card-title" style="margin-top: 16px"><h2>할부 잔여</h2></div>
        <div v-if="installments.length === 0" class="muted small">진행 중인 할부가 없어요.</div>
        <div v-for="i in installments" :key="i.id" class="list-row">
          <div style="flex: 1">
            <div>{{ i.merchant }}</div>
            <div class="muted small">{{ i.paid }}/{{ i.months }}회 · 월 {{ num(i.monthly) }}</div>
          </div>
          <span class="num">잔여 {{ num(i.remainingAmount) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.two { grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); }
</style>
