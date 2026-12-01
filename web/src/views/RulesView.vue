<script setup lang="ts">
import AdminGate from '@/components/AdminGate.vue'
import { computed, ref } from 'vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import Button from 'primevue/button'
import Tag from 'primevue/tag'
import { useToast } from 'primevue/usetoast'
import type { MerchantRule, RuleMatch } from '@core/types'
import { matchKey, UNCATEGORIZED } from '@core/categorize'
import { merchantStats } from '@core/aggregate'
import { useData } from '@/stores/data'
import CategoryTag from '@/components/CategoryTag.vue'
import { num } from '@/utils/format'

const data = useData()
const toast = useToast()
const q = ref('')
const pattern = ref('')
const match = ref<RuleMatch>('contains')
const category = ref<string | null>(null)
const busy = ref(false)

const MATCH_OPTS = [
  { label: '포함', value: 'contains' },
  { label: '정확히 일치', value: 'exact' },
]

const rules = computed(() => {
  const key = matchKey(q.value)
  return data.rules
    .filter((r) => !key || matchKey(r.pattern).includes(key) || matchKey(data.cat(r.category_id).name).includes(key))
    .sort((a, b) => (a.source === b.source ? 0 : a.source === 'user' ? -1 : 1))
})

const uncategorized = computed(() =>
  merchantStats(data.active.filter((t) => t.category_id === UNCATEGORIZED)).sort((a, b) => b.total - a.total),
)
const quickPick = ref<Record<string, string>>({})

async function persist(next: MerchantRule[], msg: string) {
  busy.value = true
  try {
    const changed = await data.saveRules(next)
    toast.add({ severity: 'success', summary: msg, detail: `거래 ${changed}건 재분류`, life: 2500 })
  } catch (e) {
    toast.add({ severity: 'error', summary: '저장 실패', detail: (e as Error).message, life: 4000 })
  } finally {
    busy.value = false
  }
}

function newRule(p: string, m: RuleMatch, c: string): MerchantRule {
  return { id: `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, pattern: p, match: m, category_id: c, priority: 0, source: 'user' }
}

async function addRule() {
  if (!pattern.value.trim() || !category.value) {
    toast.add({ severity: 'warn', summary: '키워드와 업종을 입력해 주세요', life: 2500 })
    return
  }
  await persist([...data.rules, newRule(pattern.value.trim(), match.value, category.value)], '규칙 추가됨')
  pattern.value = ''
}

async function assign(merchant: string) {
  const c = quickPick.value[merchant]
  if (!c) return
  await persist([...data.rules, newRule(merchant, 'exact', c)], `'${merchant}' 분류됨`)
}

async function removeRule(id: string) {
  await persist(data.rules.filter((r) => r.id !== id), '규칙 삭제됨')
}
</script>

<template>
  <AdminGate title="분류 규칙">
  <div class="page">
    <div class="page-head">
      <div>
        <h1>분류 규칙</h1>
        <span class="muted small">가맹점명에 키워드가 들어 있으면 해당 업종으로 자동 분류돼요. 직접 만든 규칙이 기본 규칙보다 우선합니다.</span>
      </div>
    </div>

    <div v-if="uncategorized.length" class="card">
      <div class="card-title"><h2>미분류 가맹점 {{ uncategorized.length }}곳</h2></div>
      <div v-for="m in uncategorized" :key="m.merchant" class="list-row">
        <div style="flex: 1; min-width: 0">
          <div>{{ m.merchant }}</div>
          <div class="muted small">{{ m.count }}회 · {{ num(m.total) }}원</div>
        </div>
        <Select v-model="quickPick[m.merchant]" :options="data.sortedCategories.filter((c) => c.id !== UNCATEGORIZED)" option-label="name" option-value="id" placeholder="업종 선택" size="small" style="width: 160px" />
        <Button label="적용" size="small" :disabled="!quickPick[m.merchant] || busy" @click="assign(m.merchant)" />
      </div>
    </div>

    <div class="card">
      <div class="card-title"><h2>규칙 추가</h2></div>
      <div class="row">
        <InputText v-model="pattern" placeholder="키워드 (예: 슬로우제이)" maxlength="100" style="flex: 1 1 200px" @keyup.enter="addRule" />
        <SelectButton v-model="match" :options="MATCH_OPTS" option-label="label" option-value="value" :allow-empty="false" size="small" />
        <Select v-model="category" :options="data.sortedCategories" option-label="name" option-value="id" placeholder="업종" style="width: 170px" />
        <Button label="추가" icon="pi pi-plus" :loading="busy" @click="addRule" />
      </div>
    </div>

    <div class="card" style="padding: 0">
      <div class="row" style="padding: 12px 16px">
        <h2>규칙 {{ data.rules.length }}개</h2>
        <span class="spacer" />
        <InputText v-model="q" placeholder="키워드·업종 검색" size="small" />
      </div>
      <DataTable :value="rules" paginator :rows="20" size="small">
        <Column field="pattern" header="키워드" />
        <Column header="방식" style="width: 110px"><template #body="{ data: r }">{{ r.match === 'exact' ? '정확히 일치' : '포함' }}</template></Column>
        <Column header="업종" style="width: 150px"><template #body="{ data: r }"><CategoryTag :id="r.category_id" small /></template></Column>
        <Column header="구분" style="width: 90px"><template #body="{ data: r }"><Tag :value="r.source === 'user' ? '사용자' : '기본'" :severity="r.source === 'user' ? 'info' : 'secondary'" /></template></Column>
        <Column style="width: 60px">
          <template #body="{ data: r }"><Button icon="pi pi-trash" text rounded severity="secondary" size="small" aria-label="규칙 삭제" :disabled="busy" @click="removeRule(r.id)" /></template>
        </Column>
      </DataTable>
    </div>
  </div>
  </AdminGate>
</template>
