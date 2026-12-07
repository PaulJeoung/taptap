<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import type { Transaction } from '@core/types'
import { budgetStatus, byCategory, byDay, filterRange, periodRange, sumAmount } from '@core/aggregate'
import { addMonths, daysInMonth, toDate } from '@core/dateUtil'
import { useData } from '@/stores/data'
import { useIsDesktop } from '@/composables/useBreakpoint'
import TxTimeline from '@/components/TxTimeline.vue'
import TxEditDialog from '@/components/TxEditDialog.vue'
import { dayLabel, manwon, num, pct, won } from '@/utils/format'

const data = useData()
const isDesktop = useIsDesktop()
const month = ref(`${data.today.slice(0, 7)}-01`)
const selected = ref<string | null>(null)
const editing = ref<Transaction | null>(null)

watch(
  () => data.today,
  (t) => (month.value = `${t.slice(0, 7)}-01`),
)

const range = computed(() => periodRange('month', month.value))
watch(month, (m) => data.ensureFrom(m), { immediate: true })
const txs = computed(() => filterRange(data.transactions, range.value))
const days = computed(() => byDay(txs.value))
const total = computed(() => sumAmount(txs.value))
const max = computed(() => Math.max(1, ...Object.values(days.value)))
const title = computed(() => `${month.value.slice(0, 4)}년 ${Number(month.value.slice(5, 7))}월`)

/** 일요일 시작 달력 칸 */
const cells = computed(() => {
  const lead = toDate(month.value).getUTCDay()
  const n = daysInMonth(month.value)
  const out: ({ date: string; day: number; amount: number; level: number } | null)[] = Array(lead).fill(null)
  for (let d = 1; d <= n; d++) {
    const date = `${month.value.slice(0, 8)}${String(d).padStart(2, '0')}`
    const amount = days.value[date] ?? 0
    out.push({ date, day: d, amount, level: amount ? 0.12 + (amount / max.value) * 0.73 : 0 })
  }
  return out
})

const catRows = computed(() => {
  const b = new Map(budgetStatus(data.categories, txs.value).map((x) => [x.category_id, x]))
  return byCategory(txs.value).map((c) => ({ ...c, budget: b.get(c.category_id)?.budget ?? 0 }))
})

const dayTxs = computed(() => (selected.value ? txs.value.filter((t) => t.approved_date === selected.value) : []))
const weekTotals = computed(() => {
  const rows: number[] = []
  cells.value.forEach((c, i) => {
    const w = Math.floor(i / 7)
    rows[w] = (rows[w] ?? 0) + (c?.amount ?? 0)
  })
  return rows
})

function move(n: number) {
  month.value = addMonths(month.value, n)
  selected.value = null
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="row">
        <Button icon="pi pi-chevron-left" text rounded aria-label="이전 달" @click="move(-1)" />
        <h1>{{ title }}</h1>
        <Button icon="pi pi-chevron-right" text rounded aria-label="다음 달" @click="move(1)" />
      </div>
      <div class="right">
        <div class="muted small">이번달 지출</div>
        <div class="num" style="font-size: 22px; font-weight: 800">{{ won(total) }}</div>
      </div>
    </div>

    <div class="grid" :style="{ gridTemplateColumns: isDesktop ? 'minmax(0, 1.6fr) minmax(0, 1fr)' : '1fr' }">
      <div class="card">
        <div class="cal">
          <div v-for="(d, i) in ['일', '월', '화', '수', '목', '금', '토']" :key="d" class="h" :class="{ sun: i === 0, sat: i === 6 }">{{ d }}</div>
          <template v-for="(c, i) in cells" :key="i">
            <div v-if="!c" />
            <button
              v-else
              class="c"
              :class="{ on: selected === c.date, today: c.date === data.today, strong: c.level > 0.5 }"
              :style="{ background: c.level ? `rgba(42, 120, 214, ${c.level})` : undefined }"
              @click="selected = selected === c.date ? null : c.date"
            >
              <b>{{ c.day }}</b>
              <span v-if="c.amount" class="num">{{ manwon(c.amount) }}</span>
            </button>
          </template>
        </div>
        <div class="row small muted" style="margin-top: 10px">
          적음 <span v-for="l in [0.15, 0.35, 0.6, 0.85]" :key="l" class="dot" :style="{ background: `rgba(42,120,214,${l})` }" /> 많음
          <span class="spacer" />
          <span v-for="(w, i) in weekTotals" :key="i" class="num">{{ i + 1 }}주 {{ manwon(w) }}</span>
        </div>
      </div>

      <div class="grid" style="align-content: start">
        <div v-if="selected" class="card">
          <div class="card-title">
            <h2>{{ dayLabel(selected) }}</h2>
            <span class="num" style="font-weight: 700">{{ won(sumAmount(dayTxs)) }}</span>
          </div>
          <TxTimeline :txs="dayTxs" @select="(t) => (editing = t)" />
        </div>
        <div class="card">
          <div class="card-title"><h2>업종별 · 예산</h2><RouterLink to="/budget" class="small muted">예산 설정</RouterLink></div>
          <div v-if="catRows.length === 0" class="empty">데이터 없음</div>
          <div v-for="c in catRows" :key="c.category_id" class="cat">
            <div class="row" style="justify-content: space-between">
              <span><span class="dot" :style="{ background: data.cat(c.category_id).color }" /> {{ data.cat(c.category_id).name }}</span>
              <span class="num small" :class="{ danger: c.budget > 0 && c.total > c.budget }">
                {{ num(c.total) }}<template v-if="c.budget > 0"> / {{ pct(c.total / c.budget) }}</template>
              </span>
            </div>
            <div class="bar-track">
              <div
                class="bar-fill"
                :style="{
                  width: (c.budget > 0 ? Math.min(1, c.total / c.budget) : c.ratio) * 100 + '%',
                  background: c.budget > 0 && c.total > c.budget ? 'var(--p-red-500)' : data.cat(c.category_id).color,
                }"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
    <TxEditDialog :tx="editing" @close="editing = null" />
  </div>
</template>

<style scoped>
.cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.h { text-align: center; font-size: 12px; color: var(--p-text-muted-color); padding-bottom: 4px; }
.h.sun { color: var(--p-red-400); }
.h.sat { color: var(--p-blue-400); }
.c {
  min-height: 64px; border: 1px solid var(--p-content-border-color); border-radius: 8px; padding: 4px 6px;
  display: flex; flex-direction: column; align-items: flex-start; gap: 2px; background: transparent;
  color: var(--p-text-color); cursor: pointer; font: inherit; text-align: left;
}
.c b { font-size: 12px; font-weight: 600; }
.c span { font-size: 11px; color: var(--p-text-muted-color); }
.c.strong, .c.strong span { color: #fff; }
.c.on { outline: 2px solid var(--p-primary-color); outline-offset: 1px; }
.c.today b { text-decoration: underline; }
.cat { display: grid; gap: 4px; padding: 6px 0; font-size: 13px; }
@media (max-width: 1023px) {
  .c { min-height: 50px; padding: 3px; }
}
</style>
