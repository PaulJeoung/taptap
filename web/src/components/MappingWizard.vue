<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import Message from 'primevue/message'
import type { SourceKind } from '@core/types'
import { INSTITUTIONS } from '@core/institutions'
import { api } from '@/api'

/**
 * 처음 보는 파일 형식 → 칸 짝짓기 → 사용자 프로필 저장
 * (머리줄 구성이 같은 파일은 다음부터 자동 인식)
 */
const props = defineProps<{ visible: boolean; fileName: string; sheets: { name: string; rows: string[][] }[] }>()
const emit = defineEmits<{ close: []; saved: [profileId: string] }>()

const sheetIdx = ref(0)
const headerRow = ref<number | null>(null)
const f = reactive({
  name: '',
  kind: 'card' as SourceKind,
  institution: 'shinhan_card',
  cancel: 'column' as 'column' | 'negative' | 'none',
  dateOrder: 'ymd' as 'ymd' | 'mdy' | 'dmy',
})
const cols = reactive<Record<string, number | null>>({})
const busy = ref(false)
const error = ref<string | null>(null)

const FIELDS: { key: string; label: string; required?: boolean; hint?: string }[] = [
  { key: 'date', label: '날짜', required: true, hint: '시각이 같이 있어도 돼요' },
  { key: 'merchant', label: '내용·가맹점', required: true },
  { key: 'amount', label: '금액', required: true },
  { key: 'time', label: '시각' },
  { key: 'approval_no', label: '승인번호', hint: '있으면 중복 판별이 정확해져요' },
  { key: 'card_no', label: '카드번호', hint: '끝 4자리별 결제수단 자동 등록' },
  { key: 'cancel', label: '취소 여부' },
  { key: 'installment_months', label: '할부 개월' },
  { key: 'settle_date', label: '결제일' },
]

const sheet = computed(() => props.sheets[sheetIdx.value] ?? { name: '', rows: [] })
const header = computed(() => (headerRow.value === null ? [] : sheet.value.rows[headerRow.value] ?? []))
const colOptions = computed(() => [{ label: '(없음)', value: null }, ...header.value.map((h, i) => ({ label: h || `${i + 1}번째 칸`, value: i }))])

// 머리줄 자동 추정: 칸이 가장 많이 채워진 줄
watch(
  () => [props.visible, sheetIdx.value],
  () => {
    if (!props.visible) return
    const rows = sheet.value.rows
    let best = 0
    rows.slice(0, 15).forEach((r, i) => {
      if (r.filter((c) => c.trim()).length > (rows[best]?.filter((c) => c.trim()).length ?? 0)) best = i
    })
    headerRow.value = rows.length ? best : null
    for (const k of Object.keys(cols)) delete cols[k]
    f.name = props.fileName.replace(/\.[^.]+$/, '').slice(0, 40)
    error.value = null
  },
  { immediate: true },
)
// 머리줄을 바꾸면 칸 이름으로 짐작해서 미리 채움
watch(header, (h) => {
  const guess: Record<string, RegExp> = {
    date: /일자|날짜|일시|거래일|이용일|date|posted/i,
    merchant: /가맹점|내용|적요|이용처|거래처|상호|desc|merchant|store|payee|memo/i,
    amount: /금액|이용액|출금|amount|amt|debit|withdraw/i,
    time: /시각|시간|^time$/i,
    approval_no: /승인번호|approval|auth/i,
    card_no: /카드번호|card ?no/i,
    cancel: /취소|cancel/i,
    installment_months: /할부|install/i,
    settle_date: /결제(예정)?일|payment ?date/i,
  }
  for (const [k, re] of Object.entries(guess)) {
    const i = h.findIndex((c) => re.test(c))
    cols[k] = i >= 0 ? i : null
  }
})

const KIND_OPTS = [
  { label: '카드', value: 'card' },
  { label: '은행', value: 'bank' },
  { label: '현금·기타', value: 'cash' },
]
const instOptions = computed(() => INSTITUTIONS.filter((i) => i.kind === f.kind || (f.kind === 'cash' && (i.kind === 'cash' || i.kind === 'other'))))
watch(
  () => f.kind,
  () => (f.institution = instOptions.value[0]?.code ?? 'other'),
)

async function save() {
  error.value = null
  if (headerRow.value === null) return void (error.value = '머리줄(칸 이름이 있는 줄)을 골라 주세요.')
  for (const x of FIELDS) if (x.required && (cols[x.key] === null || cols[x.key] === undefined)) return void (error.value = `'${x.label}' 칸을 골라 주세요.`)
  busy.value = true
  try {
    const p = await api.saveImportProfile({
      name: f.name,
      kind: f.kind,
      institution: f.institution,
      sheetName: sheet.value.name,
      headerRow: headerRow.value,
      header: header.value,
      columns: { ...cols },
      cancel: f.cancel,
      dateOrder: f.dateOrder,
    })
    emit('saved', p.id)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <Dialog :visible="visible" modal header="새 파일 형식 등록 (칸 짝짓기)" :style="{ width: '820px', maxWidth: '96vw' }" @update:visible="(v) => !v && emit('close')">
    <div class="grid">
      <div class="muted small">처음 보는 형식이에요. 어느 칸이 날짜·내용·금액인지 한 번만 알려주면, 같은 형식 파일은 다음부터 자동으로 읽어요.</div>

      <div class="row">
        <span class="small">시트</span>
        <SelectButton v-if="sheets.length > 1" v-model="sheetIdx" :options="sheets.map((s, i) => ({ label: s.name, value: i }))" option-label="label" option-value="value" :allow-empty="false" size="small" />
        <b v-else class="small">{{ sheet.name }}</b>
      </div>

      <div>
        <div class="small muted" style="margin-bottom: 4px">① 칸 이름이 있는 줄(머리줄)을 누르세요</div>
        <div class="preview">
          <table>
            <tr v-for="(r, i) in sheet.rows" :key="i" :class="{ hdr: i === headerRow, dim: headerRow !== null && i < headerRow }" @click="headerRow = i">
              <td class="idx">{{ i + 1 }}</td>
              <td v-for="(c, j) in r.slice(0, 12)" :key="j">{{ c }}</td>
            </tr>
          </table>
        </div>
      </div>

      <div>
        <div class="small muted" style="margin-bottom: 4px">② 칸을 짝지어 주세요 (칸 이름으로 미리 짐작해 두었어요)</div>
        <div class="map">
          <label v-for="x in FIELDS" :key="x.key" class="mrow">
            <span>{{ x.label }}<b v-if="x.required" class="danger"> *</b></span>
            <Select v-model="cols[x.key]" :options="colOptions" option-label="label" option-value="value" size="small" />
            <span class="muted small">{{ x.hint }}</span>
          </label>
        </div>
      </div>

      <div class="opts">
        <label class="grid" style="gap: 4px"><span class="small muted">③ 종류</span><SelectButton v-model="f.kind" :options="KIND_OPTS" option-label="label" option-value="value" :allow-empty="false" size="small" /></label>
        <label class="grid" style="gap: 4px"><span class="small muted">기관</span><Select v-model="f.institution" :options="instOptions" option-label="name" option-value="code" size="small" filter /></label>
        <label class="grid" style="gap: 4px">
          <span class="small muted">취소 표시</span>
          <Select v-model="f.cancel" :options="[{ label: '취소 여부 칸', value: 'column' }, { label: '음수 금액 = 환불', value: 'negative' }, { label: '없음', value: 'none' }]" option-label="label" option-value="value" size="small" />
        </label>
        <label class="grid" style="gap: 4px">
          <span class="small muted">날짜 순서</span>
          <Select v-model="f.dateOrder" :options="[{ label: '연-월-일', value: 'ymd' }, { label: '월/일/연', value: 'mdy' }, { label: '일/월/연', value: 'dmy' }]" option-label="label" option-value="value" size="small" />
        </label>
        <label class="grid" style="gap: 4px"><span class="small muted">형식 이름</span><InputText v-model="f.name" maxlength="40" size="small" /></label>
      </div>

      <Message v-if="error" severity="error" size="small" :closable="false">{{ error }}</Message>
    </div>
    <template #footer>
      <Button label="취소" text severity="secondary" @click="emit('close')" />
      <Button label="이 형식으로 등록" icon="pi pi-check" :loading="busy" @click="save" />
    </template>
  </Dialog>
</template>

<style scoped>
.preview { max-height: 220px; overflow: auto; border: 1px solid var(--p-content-border-color); border-radius: 8px; }
.preview table { border-collapse: collapse; font-size: 12px; width: max-content; min-width: 100%; }
.preview td { padding: 3px 8px; border-bottom: 1px solid var(--p-content-border-color); white-space: nowrap; max-width: 160px; overflow: hidden; text-overflow: ellipsis; }
.preview tr { cursor: pointer; }
.preview tr:hover { background: var(--p-content-hover-background); }
.preview tr.hdr { background: var(--p-highlight-background); font-weight: 700; }
.preview tr.dim { opacity: 0.45; }
.preview .idx { color: var(--p-text-muted-color); }
.map { display: grid; gap: 6px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
.mrow { display: grid; grid-template-columns: 90px 1fr; gap: 6px; align-items: center; font-size: 13px; }
.mrow .muted { grid-column: 2; }
.opts { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); }
</style>
