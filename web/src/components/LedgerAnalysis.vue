<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import SelectButton from 'primevue/selectbutton'
import Button from 'primevue/button'
import Chart from 'primevue/chart'
import type { PeriodKind } from '@core/aggregate'
import { addDays, addMonths, diffDays, DOW_KO } from '@core/dateUtil'
import {
  periodReport, spendByCategory, spendByDay, spendByDow, spendByMonth, spendInRange, spendSummary, topLabels, type LabeledSpend,
} from '@core/family'
import { useData } from '@/stores/data'
import { useChartTheme } from '@/composables/useChartTheme'
import KpiCard from '@/components/KpiCard.vue'
import CategoryDonut from '@/components/CategoryDonut.vue'
import { manwon, num, shortDate, signedPct, won } from '@/utils/format'

/** 개인 가계부 분석 (대시보드와 같은 방식, 기간 이동 가능) */
const props = defineProps<{ items: LabeledSpend[] }>()
const emit = defineEmits<{ needFrom: [date: string] }>()
const data = useData()
const theme = useChartTheme()

const kind = ref<PeriodKind>('month')
const refDate = ref(data.today)
const KINDS = [
  { label: '주', value: 'week' },
  { label: '월', value: 'month' },
  { label: '분기', value: 'quarter' },
  { label: '연', value: 'year' },
]
const PREV: Record<PeriodKind, string> = { week: '지난주', month: '지난달', quarter: '지난 분기', year: '작년' }

function move(n: number) {
  const k = kind.value
  refDate.value = k === 'week' ? addDays(refDate.value, 7 * n) : addMonths(refDate.value, n * (k === 'month' ? 1 : k === 'quarter' ? 3 : 12))
}

const s = computed(() => spendSummary(props.items, kind.value, refDate.value, data.today))
const inPeriod = computed(() => spendInRange(props.items, { from: s.value.range.from, to: s.value.range.to < data.today ? s.value.range.to : data.today }))
// 칭찬·야유: 진행 중이면 오늘까지, 지난 기간이면 기간 전체
const report = computed(() => periodReport(props.items, kind.value, s.value.range.to < data.today ? s.value.range.to : data.today))
const cats = computed(() => spendByCategory(inPeriod.value))
const top = computed(() => topLabels(inPeriod.value, 10))

// 화면에서 보는 기간(+12개월 추이·비교 기간)이 불러온 범위보다 이전이면 더 불러오기
watch(
  () => [s.value.range.from, addMonths(`${refDate.value.slice(0, 7)}-01`, -12)],
  ([a, b]) => emit('needFrom', a < b ? a : b),
  { immediate: true },
)

const bar = (labels: string[], values: number[], color = theme.value.primary) => ({
  labels,
  datasets: [{ data: values, backgroundColor: color, borderRadius: 4, maxBarThickness: 18 }],
})
const opts = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c: { raw: unknown }) => `${num(Number(c.raw))}원` } } },
  scales: {
    x: { grid: { display: false }, ticks: { color: theme.value.text, autoSkip: true, maxRotation: 0 } },
    y: { grid: { color: theme.value.grid }, border: { display: false }, ticks: { color: theme.value.text, callback: (v: number | string) => manwon(Number(v)) } },
  },
}))

const daily = computed(() => {
  const { from, to } = s.value.range
  const n = Math.min(diffDays(from, to) + 1, 366)
  const days = Array.from({ length: n }, (_, i) => addDays(from, i))
  const m = spendByDay(inPeriod.value)
  if (kind.value === 'year') {
    // 연 단위는 월별 막대
    const mm = spendByMonth(inPeriod.value)
    const months = Array.from({ length: 12 }, (_, i) => `${from.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`)
    return bar(months.map((x) => `${Number(x.slice(5))}월`), months.map((x) => mm[x] ?? 0))
  }
  return bar(days.map((d) => (n <= 7 ? shortDate(d) : String(Number(d.slice(8))))), days.map((d) => m[d] ?? 0))
})
const trend = computed(() => {
  const mm = spendByMonth(props.items)
  const keys = Array.from({ length: 12 }, (_, i) => addMonths(`${refDate.value.slice(0, 7)}-01`, i - 11).slice(0, 7))
  return bar(keys.map((k) => `${Number(k.slice(5))}월`), keys.map((k) => mm[k] ?? 0))
})
const dow = computed(() => bar(DOW_KO, spendByDow(inPeriod.value)))
const periodLabel = computed(() => `${s.value.range.from} ~ ${s.value.range.to}`)
const isCurrent = computed(() => data.today >= s.value.range.from && data.today <= s.value.range.to)
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="row">
        <Button icon="pi pi-chevron-left" text rounded aria-label="이전 기간" @click="move(-1)" />
        <span class="num small">{{ periodLabel }}</span>
        <Button icon="pi pi-chevron-right" text rounded aria-label="다음 기간" @click="move(1)" />
        <Button v-if="!isCurrent" label="오늘" text size="small" @click="refDate = data.today" />
      </div>
      <SelectButton v-model="kind" :options="KINDS" option-label="label" option-value="value" :allow-empty="false" />
    </div>

    <div class="kpis">
      <KpiCard label="쓴 돈" :value="won(s.total)" :sub="`${PREV[kind]} 같은 기간 대비 ${signedPct(s.changeRatio)}`" :sub-class="report.totalPraise ? 'success' : report.totalBoo ? 'danger' : ''" />
      <KpiCard label="건수 · 건당 평균" :value="`${s.count}건`" :sub="`평균 ${won(s.avg)}`" />
      <KpiCard label="일평균" :value="won(s.dailyAvg)" :sub="s.forecast !== null ? `기간 말 예상 ${won(s.forecast)}` : `${PREV[kind]} 같은 기간 ${won(s.prevTotal)}`" />
    </div>

    <div v-if="report.praise.length || report.totalPraise" class="card praise">
      <div class="hl-title"><i class="pi pi-star" /> 잘했어요!</div>
      <div v-if="report.totalPraise" class="hl">전체 지출이 {{ PREV[kind] }}보다 <b>{{ won(report.prevTotal - report.total) }}</b> 줄었어요</div>
      <div v-for="c in report.praise" :key="c.category_id" class="hl"><b>{{ data.cat(c.category_id).name }}</b>에서 {{ won(-c.diff) }} 아꼈어요 <span class="muted">({{ signedPct(c.ratio) }})</span></div>
    </div>
    <div v-if="report.boo.length || report.totalBoo" class="card boo">
      <div class="hl-title"><i class="pi pi-exclamation-circle" /> 이건 좀…</div>
      <div v-if="report.totalBoo" class="hl">전체 지출이 {{ PREV[kind] }}보다 {{ won(report.total - report.prevTotal) }} 늘었어요</div>
      <div v-for="c in report.boo" :key="c.category_id" class="hl"><b>{{ data.cat(c.category_id).name }}</b> {{ won(c.diff) }} 더 썼어요 <span class="muted">({{ signedPct(c.ratio) }})</span></div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-title"><h2>분류별 비중</h2></div>
        <CategoryDonut :items="cats" />
      </div>
      <div class="card">
        <div class="card-title"><h2>{{ kind === 'year' ? '월별 지출' : '일별 지출' }}</h2></div>
        <div class="chart-box" style="height: 260px"><Chart type="bar" :data="daily" :options="opts" style="height: 100%" /></div>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><h2>최근 12개월 추이</h2></div>
      <div class="chart-box" style="height: 220px"><Chart type="bar" :data="trend" :options="opts" style="height: 100%" /></div>
    </div>

    <div class="grid two">
      <div class="card">
        <div class="card-title"><h2>요일별</h2></div>
        <div class="chart-box" style="height: 200px"><Chart type="bar" :data="dow" :options="opts" style="height: 100%" /></div>
      </div>
      <div class="card">
        <div class="card-title"><h2>많이 쓴 곳 TOP 10</h2><span class="muted small">메모 또는 카드 가맹점 기준</span></div>
        <div v-if="top.length === 0" class="empty">이 기간에 기록이 없어요.</div>
        <div v-for="(t, i) in top" :key="t.label" class="list-row">
          <span class="muted num" style="width: 18px">{{ i + 1 }}</span>
          <div style="flex: 1; min-width: 0">
            <div style="white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{{ t.label }}</div>
            <div class="muted small">{{ t.count }}회 · {{ data.cat(t.category_id).name }}</div>
          </div>
          <span class="num">{{ num(t.total) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.two { grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); }
.praise { border-color: var(--p-green-300); background: color-mix(in srgb, var(--p-green-500) 7%, var(--p-content-background)); }
.boo { border-color: var(--p-orange-300); background: color-mix(in srgb, var(--p-orange-500) 7%, var(--p-content-background)); }
.hl-title { font-weight: 700; margin-bottom: 6px; display: flex; gap: 6px; align-items: center; }
.praise .hl-title { color: var(--p-green-600); }
.boo .hl-title { color: var(--p-orange-600); }
.hl { font-size: 14px; padding: 2px 0; }
</style>
