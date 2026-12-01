<script setup lang="ts">
import AdminGate from '@/components/AdminGate.vue'
import { computed, ref, watch } from 'vue'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import { useToast } from 'primevue/usetoast'
import type { Category } from '@core/types'
import { byCategory, filterRange, periodRange } from '@core/aggregate'
import { UNCATEGORIZED } from '@core/categorize'
import { useData } from '@/stores/data'
import { num, pct, won } from '@/utils/format'

const data = useData()
const toast = useToast()
const rows = ref<Category[]>([])
const saving = ref(false)
const newName = ref('')

watch(() => data.categories, (c) => (rows.value = c.map((x) => ({ ...x })).sort((a, b) => a.sort - b.sort)), { immediate: true })

const spent = computed(() => new Map(byCategory(filterRange(data.transactions, periodRange('month', data.today))).map((c) => [c.category_id, c.total])))
const used = computed(() => new Set(data.transactions.map((t) => t.category_id)))
const totalBudget = computed(() => rows.value.reduce((s, r) => s + (r.budget || 0), 0))
const totalSpent = computed(() => [...spent.value.values()].reduce((s, v) => s + v, 0))
const dirty = computed(() => JSON.stringify(rows.value) !== JSON.stringify(data.categories.slice().sort((a, b) => a.sort - b.sort)))

function add() {
  const name = newName.value.trim()
  if (!name) return
  if (rows.value.some((r) => r.name === name)) {
    toast.add({ severity: 'warn', summary: '같은 이름의 업종이 있어요', life: 2500 })
    return
  }
  rows.value.push({ id: `c_${Date.now().toString(36)}`, name, color: '#7a6fd0', icon: 'pi pi-tag', budget: 0, sort: 50 + rows.value.length })
  newName.value = ''
}

function remove(id: string) {
  rows.value = rows.value.filter((r) => r.id !== id)
}

async function save() {
  saving.value = true
  try {
    await data.saveCategories(rows.value.map((r) => ({ ...r, budget: r.budget || 0 })))
    toast.add({ severity: 'success', summary: '저장됨', life: 1800 })
  } catch (e) {
    toast.add({ severity: 'error', summary: '저장 실패', detail: (e as Error).message, life: 4000 })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AdminGate title="예산 · 업종">
  <div class="page">
    <div class="page-head">
      <div>
        <h1>예산 · 업종</h1>
        <span class="muted small">이번달 {{ won(totalSpent) }} 사용 · 월 예산 합계 {{ won(totalBudget) }}</span>
      </div>
      <Button label="저장" icon="pi pi-check" :loading="saving" :disabled="!dirty" @click="save" />
    </div>

    <div class="card">
      <div class="hdr muted small"><span>업종</span><span>색</span><span class="right">이번달 사용</span><span>월 예산(원)</span><span /></div>
      <div v-for="r in rows" :key="r.id" class="line">
        <InputText v-model="r.name" size="small" :disabled="r.id === UNCATEGORIZED" maxlength="40" />
        <input v-model="r.color" type="color" class="color" :aria-label="`${r.name} 색상`" />
        <div class="right num">
          {{ num(spent.get(r.id) ?? 0) }}
          <div v-if="r.budget" class="small" :class="(spent.get(r.id) ?? 0) > r.budget ? 'danger' : 'muted'">{{ pct((spent.get(r.id) ?? 0) / r.budget) }}</div>
        </div>
        <InputNumber v-model="r.budget" :min="0" :step="10000" size="small" locale="ko-KR" placeholder="미설정" input-class="right" />
        <Button
          icon="pi pi-trash"
          text
          rounded
          severity="secondary"
          size="small"
          :disabled="r.id === UNCATEGORIZED || used.has(r.id)"
          :title="used.has(r.id) ? '거래에 사용 중이라 삭제할 수 없어요' : '삭제'"
          aria-label="업종 삭제"
          @click="remove(r.id)"
        />
      </div>
      <div class="row" style="margin-top: 12px">
        <InputText v-model="newName" placeholder="새 업종 이름 (예: 반려동물)" size="small" maxlength="40" @keyup.enter="add" />
        <Button label="업종 추가" icon="pi pi-plus" severity="secondary" size="small" @click="add" />
      </div>
    </div>
  </div>
  </AdminGate>
</template>

<style scoped>
.hdr, .line { display: grid; grid-template-columns: minmax(0, 1.4fr) 44px minmax(0, 1fr) minmax(0, 1.2fr) 40px; gap: 10px; align-items: center; }
.hdr { padding-bottom: 6px; }
.line { padding: 6px 0; border-top: 1px solid var(--p-content-border-color); }
.color { width: 36px; height: 30px; border: 0; background: none; padding: 0; cursor: pointer; }
.line :deep(.p-inputnumber) { width: 100%; }
.line :deep(input) { width: 100%; }
</style>
