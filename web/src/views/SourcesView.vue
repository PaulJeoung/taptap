<script setup lang="ts">
import { ref, watch } from 'vue'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Button from 'primevue/button'
import ToggleSwitch from 'primevue/toggleswitch'
import { useToast } from 'primevue/usetoast'
import type { PaymentSource, SourceKind } from '@core/types'
import { INSTITUTIONS } from '@core/institutions'
import AdminGate from '@/components/AdminGate.vue'
import { api } from '@/api'
import { useData } from '@/stores/data'

const data = useData()
const toast = useToast()
const rows = ref<(Partial<PaymentSource> & { _k: number })[]>([])
const saving = ref(false)
let k = 1

watch(
  () => data.sources,
  (s) => (rows.value = s.map((x) => ({ ...x, _k: k++ }))),
  { immediate: true },
)

const KIND_OPTS: { label: string; value: SourceKind }[] = [
  { label: '카드', value: 'card' },
  { label: '은행 계좌', value: 'bank' },
  { label: '현금', value: 'cash' },
  { label: '기타', value: 'other' },
]
const instOptions = (kind?: SourceKind) => INSTITUTIONS.filter((i) => !kind || i.kind === kind || i.kind === 'other')

function add() {
  rows.value.push({ kind: 'card', institution: 'shinhan_card', name: '', last4: null, member_id: null, active: true, _k: k++ })
}

async function save() {
  saving.value = true
  try {
    data.sources = await api.saveSources(rows.value.map(({ _k, ...r }) => r))
    toast.add({ severity: 'success', summary: '저장했어요', life: 1500 })
  } catch (e) {
    toast.add({ severity: 'error', summary: '저장 실패', detail: (e as Error).message, life: 4000 })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AdminGate title="결제수단">
    <div class="page">
      <div class="page-head">
        <div>
          <h1>결제수단</h1>
          <span class="muted small">카드·은행 계좌·현금을 등록하면 거래를 카드사·은행별로 나눠 볼 수 있어요. 카드 파일을 가져오면 카드 끝 4자리별로 자동 등록돼요.</span>
        </div>
        <Button label="저장" icon="pi pi-check" :loading="saving" @click="save" />
      </div>

      <div class="card">
        <div class="hdr muted small"><span>종류</span><span>기관</span><span>이름</span><span>끝 4자리</span><span>주인</span><span>사용</span></div>
        <div v-for="r in rows" :key="r._k" class="line">
          <Select v-model="r.kind" :options="KIND_OPTS" option-label="label" option-value="value" size="small" :disabled="r.id === 'src_cash'" />
          <Select v-model="r.institution" :options="instOptions(r.kind)" option-label="name" option-value="code" size="small" filter :disabled="r.id === 'src_cash'" />
          <InputText v-model="r.name" placeholder="예: 신한카드 1234" maxlength="40" size="small" />
          <InputText v-model="r.last4" placeholder="1234" maxlength="4" size="small" inputmode="numeric" :disabled="r.kind === 'cash'" />
          <Select v-model="r.member_id" :options="[{ id: null, name: '공동' }, ...data.activeMembers]" option-label="name" option-value="id" size="small" />
          <ToggleSwitch v-model="r.active" :disabled="r.id === 'src_cash'" />
        </div>
        <Button label="결제수단 추가" icon="pi pi-plus" text size="small" style="margin-top: 8px" @click="add" />
      </div>
      <div class="muted small">그만 쓰는 카드는 삭제 대신 '사용'을 꺼 두면 지난 거래는 그대로 보여요.</div>
    </div>
  </AdminGate>
</template>

<style scoped>
.hdr, .line { display: grid; grid-template-columns: 110px 150px minmax(0, 1fr) 80px 110px 50px; gap: 8px; align-items: center; }
.hdr { padding-bottom: 6px; }
.line { padding: 6px 0; border-top: 1px solid var(--p-content-border-color); }
.line :deep(input), .line :deep(.p-select) { width: 100%; }
@media (max-width: 1023px) {
  .hdr { display: none; }
  .line { grid-template-columns: 1fr 1fr; }
}
</style>
