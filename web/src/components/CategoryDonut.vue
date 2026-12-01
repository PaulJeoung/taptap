<script setup lang="ts">
import { computed } from 'vue'
import Chart from 'primevue/chart'
import type { CategoryTotal } from '@core/aggregate'
import { useData } from '@/stores/data'
import { useChartTheme } from '@/composables/useChartTheme'
import { num, pct } from '@/utils/format'

const props = defineProps<{ items: CategoryTotal[]; height?: number }>()
const data = useData()
const theme = useChartTheme()

/** 상위 6개 + 나머지는 '그 외'로 묶어 색 수를 제한 */
const slices = computed(() => {
  const top = props.items.slice(0, 6).map((i) => ({ name: data.cat(i.category_id).name, color: data.cat(i.category_id).color, total: i.total, ratio: i.ratio }))
  const rest = props.items.slice(6)
  if (rest.length) {
    top.push({ name: '그 외', color: '#a8a59a', total: rest.reduce((s, r) => s + r.total, 0), ratio: rest.reduce((s, r) => s + r.ratio, 0) })
  }
  return top
})

const chartData = computed(() => ({
  labels: slices.value.map((s) => s.name),
  datasets: [{ data: slices.value.map((s) => s.total), backgroundColor: slices.value.map((s) => s.color), borderColor: theme.value.surface, borderWidth: 2 }],
}))
const options = {
  responsive: true,
  maintainAspectRatio: false,
  cutout: '64%',
  plugins: {
    legend: { display: false },
    tooltip: { callbacks: { label: (c: { label: string; raw: unknown }) => `${c.label} ${num(Number(c.raw))}원` } },
  },
}
</script>

<template>
  <div v-if="items.length === 0" class="empty">데이터 없음</div>
  <div v-else class="donut">
    <div class="chart-box" :style="{ height: (height ?? 180) + 'px' }">
      <Chart type="doughnut" :data="chartData" :options="options" style="height: 100%" />
    </div>
    <div class="legend">
      <div v-for="s in slices" :key="s.name" class="lg">
        <span class="dot" :style="{ background: s.color }" />
        <span class="lg-name">{{ s.name }}</span>
        <span class="muted num">{{ pct(s.ratio) }}</span>
        <span class="num lg-amt">{{ num(s.total) }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.donut { display: grid; gap: 12px; }
.legend { display: grid; gap: 6px; font-size: 13px; }
.lg { display: flex; align-items: center; gap: 8px; }
.lg-name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lg-amt { text-align: right; white-space: nowrap; }
</style>
