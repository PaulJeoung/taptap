<script setup lang="ts">
import { computed } from 'vue'
import Chart from 'primevue/chart'
import type { Settlement, SettlementSection } from '@core/types'
import { commonItemTrend, settlementItemChanges, settlementTrend, yearSummary } from '@core/family'
import { useChartTheme } from '@/composables/useChartTheme'
import KpiCard from '@/components/KpiCard.vue'
import { manwon, num, pct, signedPct, won } from '@/utils/format'

/** 가족 정산 분석: 저장된 정산 기준 (편집 중인 내용은 저장 후 반영) */
const props = defineProps<{ list: Settlement[]; month: string }>()
const theme = useChartTheme()

const trend = computed(() => settlementTrend(props.list))
const last12 = computed(() => trend.value.filter((t) => t.month <= props.month).slice(-12))
const labels = computed(() => last12.value.map((t) => `${Number(t.month.slice(5))}월`))
const year = computed(() => props.month.slice(0, 4))
const ys = computed(() => yearSummary(trend.value, year.value))

const cur = computed(() => props.list.find((s) => s.month === props.month) ?? null)
const prev = computed(() => props.list.filter((s) => s.month < props.month).sort((a, b) => b.month.localeCompare(a.month))[0] ?? null)
const changes = computed(() => (cur.value ? settlementItemChanges(cur.value.items, prev.value?.items ?? null) : []))
const praise = computed(() => changes.value.filter((c) => c.verdict === 'praise'))
const boo = computed(() => changes.value.filter((c) => c.verdict === 'boo'))
const tableRows = computed(() => changes.value.filter((c) => c.diff !== 0 || c.previous === null).slice(0, 30))

const STACK: { key: SettlementSection; label: string; color: string }[] = [
  { key: 'loan', label: '대출', color: '#e34948' },
  { key: 'saving', label: '저축', color: '#2a78d6' },
  { key: 'common', label: '공동', color: '#eda100' },
  { key: 'member', label: '개인', color: '#7a6fd0' },
  { key: 'other', label: '기타', color: '#a8a59a' },
]

const won$ = (c: { dataset: { label?: string }; raw: unknown }) => `${c.dataset.label ?? ''} ${num(Number(c.raw))}원`
const baseOpts = (stacked = false, yFmt: (v: number) => string = (v) => manwon(v)) => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { labels: { color: theme.value.text, boxWidth: 12 } }, tooltip: { callbacks: { label: won$ } } },
  scales: {
    x: { stacked, grid: { display: false }, ticks: { color: theme.value.text } },
    y: { stacked, grid: { color: theme.value.grid }, border: { display: false }, ticks: { color: theme.value.text, callback: (v: number | string) => yFmt(Number(v)) } },
  },
})

const composition = computed(() => ({
  labels: labels.value,
  datasets: [
    ...STACK.map((s) => ({ type: 'bar', label: s.label, data: last12.value.map((t) => t.bySection[s.key]), backgroundColor: s.color, stack: 'exp', maxBarThickness: 26 })),
    { type: 'line', label: '수입', data: last12.value.map((t) => t.income), borderColor: '#1baf7a', backgroundColor: '#1baf7a', borderWidth: 2, pointRadius: 3, tension: 0.2 },
  ],
}))
const savingRate = computed(() => ({
  labels: labels.value,
  datasets: [{ label: '저축률', data: last12.value.map((t) => (t.savingRate === null ? null : Math.round(t.savingRate * 1000) / 10)), borderColor: '#2a78d6', backgroundColor: '#2a78d6', borderWidth: 2, pointRadius: 3, tension: 0.2 }],
}))
const savingOpts = computed(() => ({
  ...baseOpts(false, (v) => `${v}%`),
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c: { raw: unknown }) => `저축률 ${c.raw}%` } } },
}))
const balances = computed(() => ({
  labels: labels.value,
  datasets: [
    { label: '대출 잔액', data: last12.value.map((t) => t.loanBalance || null), borderColor: '#e34948', backgroundColor: '#e34948', borderWidth: 2, pointRadius: 3, tension: 0.2 },
    { label: '통장 잔액', data: last12.value.map((t) => t.assets || null), borderColor: '#3aa0b8', backgroundColor: '#3aa0b8', borderWidth: 2, pointRadius: 3, tension: 0.2 },
  ],
}))
const LINE_COLORS = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#6250d6']
const commonTrend = computed(() => {
  const months = last12.value.map((t) => t.month)
  const t = commonItemTrend(props.list.filter((s) => months.includes(s.month)))
  return {
    labels: t.months.map((m) => `${Number(m.slice(5))}월`),
    datasets: t.series.map((s, i) => ({ label: s.name, data: s.values, borderColor: LINE_COLORS[i], backgroundColor: LINE_COLORS[i], borderWidth: 2, pointRadius: 3, tension: 0.2 })),
  }
})
</script>

<template>
  <div class="page">
    <div v-if="list.length === 0" class="card empty">저장된 정산이 있어야 분석할 수 있어요.</div>
    <template v-else>
      <div class="card-title"><h2>{{ year }}년 누적 ({{ ys.months }}개월)</h2></div>
      <div class="kpis">
        <KpiCard label="누적 수입" :value="won(ys.income)" />
        <KpiCard label="누적 지출 (대출·저축 포함)" :value="won(ys.expense)" />
        <KpiCard label="누적 수지" :value="won(ys.net)" :sub="ys.net < 0 ? '적자' : '흑자'" :sub-class="ys.net < 0 ? 'danger' : 'success'" />
        <KpiCard label="누적 저축" :value="won(ys.saving)" :sub="`저축률 ${pct(ys.savingRate, 1)}`" />
      </div>

      <div v-if="cur && prev && (praise.length || boo.length)" class="grid two">
        <div v-if="praise.length" class="card praise">
          <div class="hl-title"><i class="pi pi-star" /> 지난달보다 아낀 항목</div>
          <div v-for="c in praise" :key="c.section_label + c.name" class="hl">
            <b>{{ c.section_label }} · {{ c.name }}</b> {{ won(-c.diff) }} 줄었어요 <span class="muted">({{ signedPct(c.ratio) }})</span>
          </div>
        </div>
        <div v-if="boo.length" class="card boo">
          <div class="hl-title"><i class="pi pi-exclamation-circle" /> 지난달보다 늘어난 항목</div>
          <div v-for="c in boo" :key="c.section_label + c.name" class="hl">
            <b>{{ c.section_label }} · {{ c.name }}</b> {{ won(c.diff) }} 늘었어요 <span class="muted">({{ signedPct(c.ratio) }})</span>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><h2>월별 지출 구성과 수입</h2><span class="muted small">최근 12개월 · 막대 = 지출, 선 = 수입</span></div>
        <div class="chart-box" style="height: 280px"><Chart type="bar" :data="composition" :options="baseOpts(true)" style="height: 100%" /></div>
      </div>

      <div class="grid two">
        <div class="card">
          <div class="card-title"><h2>저축률</h2><span class="muted small">저축 ÷ 수입</span></div>
          <div class="chart-box" style="height: 200px"><Chart type="line" :data="savingRate" :options="savingOpts" style="height: 100%" /></div>
        </div>
        <div class="card">
          <div class="card-title"><h2>대출 잔액 · 통장 잔액</h2></div>
          <div class="chart-box" style="height: 200px"><Chart type="line" :data="balances" :options="baseOpts()" style="height: 100%" /></div>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><h2>공동 지출 주요 항목 추이</h2><span class="muted small">기간 합계 상위 6개</span></div>
        <div class="chart-box" style="height: 240px"><Chart type="line" :data="commonTrend" :options="baseOpts()" style="height: 100%" /></div>
      </div>

      <div class="card" style="padding: 0">
        <div style="padding: 12px 16px" class="card-title">
          <h2>{{ Number(month.slice(5)) }}월 항목별 전월 대비</h2>
          <span class="muted small">{{ prev ? `비교: ${prev.month}` : '비교할 이전 정산 없음' }}</span>
        </div>
        <div v-if="!cur" class="empty">이 달 정산이 없어요.</div>
        <table v-else class="tbl">
          <thead>
            <tr><th>섹션</th><th>항목</th><th class="right">이번 달</th><th class="right">지난달</th><th class="right">증감</th></tr>
          </thead>
          <tbody>
            <tr v-for="c in tableRows" :key="c.section + c.section_label + c.name" :class="c.verdict">
              <td class="muted small">{{ c.section_label }}</td>
              <td>{{ c.name }}</td>
              <td class="right num">{{ num(c.current) }}</td>
              <td class="right num muted">{{ c.previous === null ? '신규' : num(c.previous) }}</td>
              <td class="right num" :class="c.verdict === 'praise' ? 'success' : c.verdict === 'boo' ? 'danger' : 'muted'">
                {{ c.diff > 0 ? '+' : '' }}{{ num(c.diff) }}
                <i v-if="c.verdict === 'praise'" class="pi pi-star" style="font-size: 11px" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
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
.tbl { width: 100%; border-collapse: collapse; font-size: 13px; }
.tbl th { text-align: left; font-weight: 600; color: var(--p-text-muted-color); padding: 6px 16px; border-bottom: 1px solid var(--p-content-border-color); }
.tbl td { padding: 6px 16px; border-top: 1px solid var(--p-content-border-color); }
.tbl .right, .tbl th.right { text-align: right; }
tr.praise td { background: color-mix(in srgb, var(--p-green-500) 5%, transparent); }
tr.boo td { background: color-mix(in srgb, var(--p-orange-500) 5%, transparent); }
</style>
