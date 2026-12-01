<script setup lang="ts">
import { computed } from 'vue'
import type { Transaction } from '@core/types'
import { useData } from '@/stores/data'
import { dayLabel, num } from '@/utils/format'

const props = defineProps<{ txs: Transaction[]; limit?: number }>()
const emit = defineEmits<{ select: [tx: Transaction] }>()
const data = useData()

const groups = computed(() => {
  const list = props.limit ? props.txs.slice(0, props.limit) : props.txs
  const m = new Map<string, Transaction[]>()
  for (const t of list) {
    const g = m.get(t.approved_date) ?? []
    g.push(t)
    m.set(t.approved_date, g)
  }
  return [...m.entries()].map(([date, items]) => ({
    date,
    items,
    total: items.filter((t) => t.status === 'approved').reduce((s, t) => s + t.amount, 0),
  }))
})
</script>

<template>
  <div v-if="groups.length === 0" class="empty">이 기간에 거래가 없어요.</div>
  <div v-for="g in groups" :key="g.date" class="group">
    <div class="day"><span>{{ dayLabel(g.date) }}</span><span class="num">-{{ num(g.total) }}</span></div>
    <div v-for="t in g.items" :key="t.id" class="item clickable" @click="emit('select', t)">
      <div class="ic" :style="{ color: data.cat(t.category_id).color, background: data.cat(t.category_id).color + '1f' }">
        <i :class="data.cat(t.category_id).icon" />
      </div>
      <div class="body">
        <div class="name" :class="{ cancelled: t.status === 'cancelled' }">{{ t.merchant_norm }}</div>
        <div class="meta">
          {{ t.approved_time.slice(0, 5) }} · {{ data.cat(t.category_id).name }}
          <template v-if="t.installment_months > 1"> · {{ t.installment_months }}개월 할부</template>
          <template v-if="t.status === 'cancelled'"> · 취소</template>
          <template v-if="t.memo"> · {{ t.memo }}</template>
        </div>
      </div>
      <div class="amt num" :class="{ cancelled: t.status === 'cancelled' }">{{ num(t.amount) }}</div>
    </div>
  </div>
</template>

<style scoped>
.group + .group { margin-top: 6px; }
.day { display: flex; justify-content: space-between; font-size: 12px; color: var(--p-text-muted-color); padding: 10px 2px 4px; }
.item { display: flex; align-items: center; gap: 10px; padding: 8px 2px; border-radius: 8px; }
.item:hover { background: var(--p-content-hover-background); }
.ic { width: 34px; height: 34px; border-radius: 50%; display: flex; align-items: center; justify-content: center; flex: none; }
.body { flex: 1; min-width: 0; }
.name { font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.meta { font-size: 11px; color: var(--p-text-muted-color); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.amt { font-size: 14px; font-weight: 600; }
.cancelled { text-decoration: line-through; color: var(--p-text-muted-color); }
</style>
