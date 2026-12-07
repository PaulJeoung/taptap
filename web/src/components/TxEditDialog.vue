<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import Checkbox from 'primevue/checkbox'
import Textarea from 'primevue/textarea'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import { useToast } from 'primevue/usetoast'
import type { Transaction } from '@core/types'
import { useData } from '@/stores/data'
import { useSession } from '@/stores/session'
import { dayLabel, won } from '@/utils/format'

const props = defineProps<{ tx: Transaction | null }>()
const emit = defineEmits<{ close: [] }>()
const data = useData()
const session = useSession()
const toast = useToast()

const visible = computed({
  get: () => props.tx !== null,
  set: (v) => !v && emit('close'),
})
const category = ref('')
const memberId = ref<string | null>(null)
const applyAll = ref(true)
const memo = ref('')
const tags = ref('')
const saving = ref(false)

watch(
  () => props.tx,
  (t) => {
    if (!t) return
    category.value = t.category_id
    memberId.value = t.member_id ?? null
    applyAll.value = session.admin
    memo.value = t.memo
    tags.value = t.tags.join(', ')
  },
  { immediate: true },
)

const sameMerchantCount = computed(() =>
  props.tx ? data.transactions.filter((t) => t.merchant_norm === props.tx!.merchant_norm).length : 0,
)

async function save() {
  if (!props.tx) return
  saving.value = true
  try {
    const changedCat = category.value !== props.tx.category_id
    await data.updateTx(props.tx.id, {
      memo: memo.value.trim(),
      tags: tags.value.split(',').map((s) => s.trim()).filter(Boolean),
      ...(memberId.value !== (props.tx.member_id ?? null) ? { member_id: memberId.value } : {}),
      ...(changedCat ? { category_id: category.value, apply_to_merchant: session.admin && applyAll.value } : {}),
    })
    toast.add({ severity: 'success', summary: '저장됨', life: 1800 })
    emit('close')
  } catch (e) {
    toast.add({ severity: 'error', summary: '저장 실패', detail: (e as Error).message, life: 4000 })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog v-model:visible="visible" modal header="거래 상세" :style="{ width: '440px', maxWidth: '94vw' }">
    <div v-if="tx" class="grid">
      <div>
        <div class="muted small">{{ dayLabel(tx.approved_date) }} {{ tx.approved_time }}</div>
        <div style="font-size: 18px; font-weight: 700">{{ tx.merchant_raw }}</div>
        <div class="num" style="font-size: 22px; font-weight: 700; margin-top: 4px">
          {{ won(tx.amount) }}
          <span v-if="tx.status === 'cancelled'" class="danger small">(취소)</span>
        </div>
        <div class="muted small" style="margin-top: 4px">
          {{ tx.installment_months > 1 ? `${tx.installment_months}개월 할부` : '일시불' }} · 승인번호 {{ tx.approval_no || '-' }} ·
          결제일 {{ tx.settle_date ?? '미정' }} · 카드 *{{ tx.card_last4 }}
        </div>
      </div>
      <label class="grid" style="gap: 4px">
        <span class="small muted">업종</span>
        <Select v-model="category" :options="data.sortedCategories" option-label="name" option-value="id" />
      </label>
      <div v-if="category !== tx.category_id && !session.admin" class="small muted">
        이 거래 1건만 바뀝니다. 같은 가맹점 전체에 적용하려면 관리 모드에서 바꿔 주세요.
      </div>
      <label v-if="category !== tx.category_id && session.admin" class="row small">
        <Checkbox v-model="applyAll" binary />
        '{{ tx.merchant_norm }}' 의 다른 거래({{ sameMerchantCount }}건)와 앞으로 들어올 거래에도 적용
      </label>
      <label class="grid" style="gap: 4px">
        <span class="small muted">사용한 사람</span>
        <Select
          v-model="memberId"
          :options="[{ id: null, name: '공동 (가족)' }, ...data.activeMembers]"
          option-label="name"
          option-value="id"
        />
        <span class="small muted">지정하면 그 사람 개인 가계부에 함께 잡히고, 정산의 공동 카드 합계에서는 빠져요.</span>
      </label>
      <label class="grid" style="gap: 4px">
        <span class="small muted">메모</span>
        <Textarea v-model="memo" rows="2" maxlength="500" auto-resize placeholder="예: 아이 생일 선물" />
      </label>
      <label class="grid" style="gap: 4px">
        <span class="small muted">태그 (쉼표로 구분)</span>
        <InputText v-model="tags" placeholder="예: 여행, 경조사" />
      </label>
    </div>
    <template #footer>
      <Button label="닫기" severity="secondary" text @click="emit('close')" />
      <Button label="저장" icon="pi pi-check" :loading="saving" @click="save" />
    </template>
  </Dialog>
</template>
