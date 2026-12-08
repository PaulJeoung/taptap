<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { useToast } from 'primevue/usetoast'
import { CASH_SOURCE_ID } from '@core/institutions'
import { api } from '@/api'
import { useData } from '@/stores/data'

/** 현금·계좌이체 등 카드 파일에 없는 가족 지출 직접 추가 */
const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: [] }>()
const data = useData()
const toast = useToast()

const f = reactive({ date: data.today, amount: null as number | null, merchant: '', category_id: 'food', source_id: CASH_SOURCE_ID, method: '', member_id: null as string | null, memo: '' })
const busy = ref(false)
const error = ref<string | null>(null)
watch(
  () => props.visible,
  (v) => {
    if (!v) return
    Object.assign(f, { date: data.today, amount: null, merchant: '', memo: '', method: '' })
    error.value = null
  },
)
const sources = computed(() => data.sources.filter((s) => s.active))
const METHOD_OPTS = [
  { label: '결제수단에 맞게 자동', value: '' },
  { label: '현금', value: 'cash' },
  { label: '계좌이체', value: 'transfer' },
  { label: '카드', value: 'card' },
]

async function save() {
  error.value = null
  if (!f.amount || f.amount <= 0) return void (error.value = '금액을 입력해 주세요.')
  if (!f.merchant.trim()) return void (error.value = '내용을 입력해 주세요.')
  busy.value = true
  try {
    await api.addTransaction({ ...f, amount: f.amount, method: f.method || undefined })
    await data.load()
    toast.add({ severity: 'success', summary: '추가했어요', life: 1500 })
    emit('close')
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Dialog :visible="visible" modal header="지출 직접 추가" :style="{ width: '420px', maxWidth: '94vw' }" @update:visible="(v) => !v && emit('close')">
    <div class="grid">
      <div class="muted small">현금·계좌이체처럼 카드 파일에 없는 지출을 넣어요. 개인 지출은 개인 가계부에서 기록하면 여기에도 자동으로 올라와요.</div>
      <input v-model="f.date" type="date" class="p-inputtext" aria-label="날짜" />
      <InputNumber v-model="f.amount" placeholder="금액" :min="1" locale="ko-KR" suffix="원" fluid :input-props="{ inputmode: 'numeric' }" />
      <InputText v-model="f.merchant" placeholder="내용 (예: 시장 반찬)" maxlength="100" />
      <Select v-model="f.category_id" :options="data.sortedCategories" option-label="name" option-value="id" />
      <div class="row2">
        <Select v-model="f.source_id" :options="sources" option-label="name" option-value="id" placeholder="결제수단" />
        <Select v-model="f.method" :options="METHOD_OPTS" option-label="label" option-value="value" />
      </div>
      <Select v-model="f.member_id" :options="[{ id: null, name: '공동 (가족)' }, ...data.activeMembers]" option-label="name" option-value="id" />
      <InputText v-model="f.memo" placeholder="메모" maxlength="500" />
      <Message v-if="error" severity="error" size="small" :closable="false">{{ error }}</Message>
    </div>
    <template #footer>
      <Button label="취소" text severity="secondary" @click="emit('close')" />
      <Button label="추가" icon="pi pi-plus" :loading="busy" @click="save" />
    </template>
  </Dialog>
</template>

<style scoped>
.row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
</style>
