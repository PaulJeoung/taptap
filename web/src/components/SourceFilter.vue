<script setup lang="ts">
import { computed } from 'vue'
import MultiSelect from 'primevue/multiselect'
import Button from 'primevue/button'
import { useData } from '@/stores/data'

/** 대시보드·거래내역·달력·분석 공통 필터: 기관(카드사·은행) · 결제수단 */
const data = useData()

const sourceOptions = computed(() =>
  data.sources.filter((s) => !data.filter.institutions.length || data.filter.institutions.includes(s.institution)),
)
function clear() {
  data.filter.institutions = []
  data.filter.sources = []
}
</script>

<template>
  <div v-if="data.sources.length > 1 || data.filterActive" class="sf" :class="{ on: data.filterActive }">
    <i class="pi pi-filter muted" aria-hidden="true" />
    <MultiSelect
      v-model="data.filter.institutions"
      :options="data.institutions"
      option-label="name"
      option-value="code"
      placeholder="카드사·은행 전체"
      :max-selected-labels="2"
      selected-items-label="{0}곳 선택"
      size="small"
      class="sel"
    />
    <MultiSelect
      v-model="data.filter.sources"
      :options="sourceOptions"
      option-label="name"
      option-value="id"
      placeholder="결제수단 전체"
      :max-selected-labels="2"
      selected-items-label="{0}개 선택"
      size="small"
      filter
      class="sel"
    />
    <Button v-if="data.filterActive" label="필터 해제" text size="small" @click="clear" />
    <span v-if="data.filterActive" class="small muted">필터가 적용된 화면이에요 ({{ data.transactions.length }}건)</span>
  </div>
</template>

<style scoped>
.sf { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 6px 10px; border-radius: 10px; border: 1px dashed var(--p-content-border-color); }
.sf.on { border-style: solid; border-color: var(--p-primary-color); background: color-mix(in srgb, var(--p-primary-color) 5%, transparent); }
.sel { min-width: 170px; }
@media (max-width: 1023px) {
  .sel { flex: 1 1 45%; min-width: 0; }
}
</style>
