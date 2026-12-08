<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import SelectButton from 'primevue/selectbutton'
import Select from 'primevue/select'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Message from 'primevue/message'
import Checkbox from 'primevue/checkbox'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import type { LedgerEntry } from '@core/types'
import { periodReport, type LabeledSpend, type SpendItem } from '@core/family'
import { addMonths } from '@core/dateUtil'
import { api, ApiError, type LedgerData } from '@/api'
import { useData } from '@/stores/data'
import MemberChips from '@/components/MemberChips.vue'
import MemberPinGate from '@/components/MemberPinGate.vue'
import KpiCard from '@/components/KpiCard.vue'
import LedgerAnalysis from '@/components/LedgerAnalysis.vue'
import { dayLabel, num, pct, signedPct, won } from '@/utils/format'

const data = useData()
const route = useRoute()
const router = useRouter()
const toast = useToast()
const confirm = useConfirm()

const selectedId = computed(() => (route.query.m as string) || null)
const member = computed(() => data.activeMembers.find((m) => m.id === selectedId.value) ?? null)
const ledger = ref<LedgerData | null>(null)
const loading = ref(false)
const kind = ref<'week' | 'month'>('month')

function select(id: string) {
  router.replace({ query: { ...route.query, m: id } })
  data.loadMembers().catch(() => undefined) // 다른 기기에서 번호를 정한 경우 반영
}
onMounted(() => data.loadMembers().catch(() => undefined))

// 비교에 지난달이 필요하므로 13개월치 조회
const defaultFrom = () => addMonths(`${data.today.slice(0, 7)}-01`, -13)
const fromDate = ref(defaultFrom())
const tab = ref<'records' | 'analysis'>('records')

/** 분석에서 13개월보다 이전 기간을 보면 그 시작일부터 다시 불러옴 */
function needFrom(date: string) {
  if (date < fromDate.value) {
    fromDate.value = date
    loadLedger()
  }
}

async function loadLedger() {
  ledger.value = null
  if (!member.value?.unlocked) return
  loading.value = true
  try {
    ledger.value = await api.ledger(member.value.id, fromDate.value)
  } catch (e) {
    if (e instanceof ApiError && (e.body.locked || e.body.mustChange || e.body.needSetup)) await data.loadMembers()
    else toast.add({ severity: 'error', summary: '불러오지 못했어요', detail: (e as Error).message, life: 4000 })
  } finally {
    loading.value = false
  }
}
watch(
  () => [member.value?.id, member.value?.unlocked],
  () => {
    fromDate.value = defaultFrom()
    loadLedger()
  },
  { immediate: true },
)

// 직접 입력 + 본인 지정 카드 거래
// 분석용: 메모(직접 입력) 또는 가맹점(카드)을 이름으로
const labeled = computed<LabeledSpend[]>(() => [
  ...(ledger.value?.entries ?? []).map((e) => ({ date: e.date, amount: e.amount, category_id: e.category_id, label: e.memo || data.cat(e.category_id).name })),
  ...(ledger.value?.cards ?? []).map((t) => ({ date: t.approved_date, amount: t.amount, category_id: t.category_id, label: t.merchant_norm })),
])

const spend = computed<SpendItem[]>(() => [
  ...(ledger.value?.entries ?? []).map((e) => ({ date: e.date, amount: e.amount, category_id: e.category_id })),
  ...(ledger.value?.cards ?? []).map((t) => ({ date: t.approved_date, amount: t.amount, category_id: t.category_id })),
])
const report = computed(() => periodReport(spend.value, kind.value, data.today))
const PERIOD = { week: '지난주', month: '지난달' }

type Row = { key: string; date: string; name: string; amount: number; category_id: string; card: boolean; entry?: LedgerEntry }
const rows = computed<Row[]>(() =>
  [
    ...(ledger.value?.entries ?? []).map((e) => ({ key: e.id, date: e.date, name: e.memo || data.cat(e.category_id).name, amount: e.amount, category_id: e.category_id, card: false, entry: e })),
    ...(ledger.value?.cards ?? []).map((t) => ({ key: t.id, date: t.approved_date, name: t.merchant_norm, amount: t.amount, category_id: t.category_id, card: true })),
  ].sort((a, b) => b.date.localeCompare(a.date)),
)
const groups = computed(() => {
  const m = new Map<string, Row[]>()
  for (const r of rows.value.slice(0, 200)) m.set(r.date, [...(m.get(r.date) ?? []), r])
  return [...m.entries()].map(([date, items]) => ({ date, items, total: items.reduce((s, x) => s + x.amount, 0) }))
})

// 입력
const form = reactive({ date: data.today, amount: null as number | null, category_id: 'food', memo: '', share_to_family: true, source_id: 'src_cash' })
const ledgerSources = computed(() => data.sources.filter((s) => s.active))
const saving = ref(false)
async function add() {
  if (!member.value) return
  if (!form.amount || form.amount <= 0) return void toast.add({ severity: 'warn', summary: '금액을 입력해 주세요', life: 2000 })
  saving.value = true
  try {
    await api.addLedger(member.value.id, { date: form.date, amount: form.amount, category_id: form.category_id, memo: form.memo.trim(), share_to_family: form.share_to_family, source_id: form.source_id })
    form.amount = null
    form.memo = ''
    await loadLedger()
    toast.add({ severity: 'success', summary: '기록했어요', life: 1500 })
  } catch (e) {
    toast.add({ severity: 'error', summary: '저장 실패', detail: (e as Error).message, life: 4000 })
  } finally {
    saving.value = false
  }
}

// 수정·삭제
const editing = ref<LedgerEntry | null>(null)
const edit = reactive({ date: '', amount: 0, category_id: '', memo: '', share_to_family: true, source_id: 'src_cash' })
function openEdit(e: LedgerEntry) {
  editing.value = e
  Object.assign(edit, { date: e.date, amount: e.amount, category_id: e.category_id, memo: e.memo, share_to_family: e.share_to_family ?? true, source_id: e.source_id ?? 'src_cash' })
}
async function saveEdit() {
  if (!member.value || !editing.value) return
  try {
    await api.editLedger(member.value.id, editing.value.id, { ...edit })
    editing.value = null
    await loadLedger()
  } catch (e) {
    toast.add({ severity: 'error', summary: '저장 실패', detail: (e as Error).message, life: 4000 })
  }
}
function remove() {
  const e = editing.value
  if (!member.value || !e) return
  confirm.require({
    message: `${won(e.amount)} 내역을 삭제할까요?`,
    header: '삭제',
    acceptLabel: '삭제',
    rejectLabel: '취소',
    accept: async () => {
      await api.deleteLedger(member.value!.id, e.id)
      editing.value = null
      await loadLedger()
    },
  })
}

async function lock() {
  if (!member.value) return
  await api.memberLock(member.value.id)
  await data.loadMembers()
}

const maxCat = computed(() => Math.max(1, ...report.value.categories.map((c) => Math.max(c.current, c.previous))))
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>개인 가계부</h1>
        <span class="muted small">각자 쓴 돈을 기록하고, 지난주·지난달과 비교해요.</span>
      </div>
    </div>

    <MemberChips :members="data.activeMembers" :selected="selectedId" @select="select" />

    <div v-if="!member" class="card empty">위에서 가계부를 고르세요.</div>
    <MemberPinGate v-else-if="!member.unlocked" :member="member" />

    <template v-else>
      <div class="row">
        <SelectButton v-model="tab" :options="[{ label: '기록', value: 'records' }, { label: '분석', value: 'analysis' }]" option-label="label" option-value="value" :allow-empty="false" />
        <span class="spacer" />
        <Button label="잠그기" icon="pi pi-lock" text size="small" severity="secondary" @click="lock" />
      </div>

      <LedgerAnalysis v-if="tab === 'analysis'" :items="labeled" @need-from="needFrom" />

      <template v-else>
      <div class="row">
        <SelectButton v-model="kind" :options="[{ label: '이번 주', value: 'week' }, { label: '이번 달', value: 'month' }]" option-label="label" option-value="value" :allow-empty="false" />
      </div>

      <div class="kpis">
        <KpiCard
          :label="kind === 'week' ? '이번 주 쓴 돈' : '이번 달 쓴 돈'"
          :value="won(report.total)"
          :sub="`${PERIOD[kind]} 같은 기간 대비 ${signedPct(report.totalRatio)}`"
          :sub-class="report.totalPraise ? 'success' : report.totalBoo ? 'danger' : ''"
        />
        <KpiCard label="건수" :value="`${report.count}건`" :sub="`${PERIOD[kind]} ${won(report.prevTotal)}`" />
      </div>

      <!-- 칭찬 · 야유 -->
      <div v-if="report.totalPraise || report.praise.length" class="card praise">
        <div class="hl-title"><i class="pi pi-star" /> 잘했어요!</div>
        <div v-if="report.totalPraise" class="hl">전체 지출이 {{ PERIOD[kind] }}보다 <b>{{ won(report.prevTotal - report.total) }}</b> 줄었어요 ({{ signedPct(report.totalRatio) }})</div>
        <div v-for="c in report.praise" :key="c.category_id" class="hl">
          <b>{{ data.cat(c.category_id).name }}</b>에서 {{ won(-c.diff) }} 아꼈어요 <span class="muted">({{ signedPct(c.ratio) }})</span>
        </div>
      </div>
      <div v-if="report.totalBoo || report.boo.length" class="card boo">
        <div class="hl-title"><i class="pi pi-exclamation-circle" /> 이건 좀…</div>
        <div v-if="report.totalBoo" class="hl">전체 지출이 {{ PERIOD[kind] }}보다 {{ won(report.total - report.prevTotal) }} 늘었어요 ({{ signedPct(report.totalRatio) }})</div>
        <div v-for="c in report.boo" :key="c.category_id" class="hl">
          <b>{{ data.cat(c.category_id).name }}</b> {{ won(c.diff) }} 더 썼어요 <span class="muted">({{ signedPct(c.ratio) }})</span>
        </div>
      </div>

      <!-- 빠른 입력 -->
      <form class="card add" @submit.prevent="add">
        <input v-model="form.date" type="date" class="p-inputtext date" aria-label="날짜" />
        <InputNumber v-model="form.amount" placeholder="금액" :min="1" locale="ko-KR" suffix="원" input-class="amt" :input-props="{ inputmode: 'numeric' }" />
        <Select v-model="form.category_id" :options="data.sortedCategories" option-label="name" option-value="id" class="cat" />
        <InputText v-model="form.memo" placeholder="메모 (예: 점심)" maxlength="200" class="memo" />
        <Select v-model="form.source_id" :options="ledgerSources" option-label="name" option-value="id" class="cat" aria-label="결제수단" />
        <label class="row small share" title="끄면 개인 가계부에만 남아요"><Checkbox v-model="form.share_to_family" binary /> 가족 거래내역에 포함</label>
        <Button type="submit" label="기록" icon="pi pi-plus" :loading="saving" />
      </form>

      <div class="grid two">
        <div class="card">
          <div class="card-title"><h2>분류별</h2><span class="muted small">막대: 이번 · 회색: {{ PERIOD[kind] }}</span></div>
          <div v-if="report.categories.length === 0" class="empty">아직 기록이 없어요.</div>
          <div v-for="c in report.categories" :key="c.category_id" class="cat-row">
            <div class="row" style="justify-content: space-between">
              <span><span class="dot" :style="{ background: data.cat(c.category_id).color }" /> {{ data.cat(c.category_id).name }}</span>
              <span class="num small">
                {{ num(c.current) }}
                <span :class="c.diff < 0 ? 'success' : c.diff > 0 ? 'danger' : 'muted'">({{ c.ratio === null ? '신규' : pct(c.ratio) }})</span>
              </span>
            </div>
            <div class="bar-track"><div class="bar-fill" :style="{ width: (c.current / maxCat) * 100 + '%', background: data.cat(c.category_id).color }" /></div>
            <div class="bar-track prev"><div class="bar-fill" :style="{ width: (c.previous / maxCat) * 100 + '%', background: 'var(--p-surface-400)' }" /></div>
          </div>
        </div>

        <div class="card">
          <div class="card-title"><h2>최근 기록</h2><span class="muted small">카드 = 가족 카드에서 본인으로 지정한 거래</span></div>
          <div v-if="loading" class="empty">불러오는 중…</div>
          <div v-else-if="groups.length === 0" class="empty">아직 기록이 없어요.</div>
          <div v-for="g in groups" :key="g.date">
            <div class="day"><span>{{ dayLabel(g.date) }}</span><span class="num">-{{ num(g.total) }}</span></div>
            <div v-for="r in g.items" :key="r.key" class="item" :class="{ clickable: !r.card }" @click="r.entry && openEdit(r.entry)">
              <span class="dot" :style="{ background: data.cat(r.category_id).color }" />
              <span class="name">{{ r.name }}</span>
              <span v-if="r.card" class="tag">카드</span>
              <span class="muted small">{{ data.cat(r.category_id).name }}</span>
              <span class="num amt">{{ num(r.amount) }}</span>
            </div>
          </div>
        </div>
      </div>
      </template>
    </template>

    <Dialog :visible="!!editing" modal header="기록 수정" :style="{ width: '380px', maxWidth: '94vw' }" @update:visible="(v) => !v && (editing = null)">
      <div class="grid">
        <input v-model="edit.date" type="date" class="p-inputtext" aria-label="날짜" />
        <InputNumber v-model="edit.amount" :min="1" locale="ko-KR" suffix="원" fluid />
        <Select v-model="edit.category_id" :options="data.sortedCategories" option-label="name" option-value="id" />
        <InputText v-model="edit.memo" maxlength="200" placeholder="메모" />
        <Select v-model="edit.source_id" :options="ledgerSources" option-label="name" option-value="id" aria-label="결제수단" />
        <label class="row small"><Checkbox v-model="edit.share_to_family" binary /> 가족 거래내역에 포함</label>
        <Message severity="secondary" size="small" :closable="false">
          {{ edit.share_to_family ? '가족 거래내역에도 날짜·금액·분류·메모가 보여요.' : '본인 가계부에만 보이는 기록이에요.' }}
        </Message>
      </div>
      <template #footer>
        <Button label="삭제" severity="danger" text @click="remove" />
        <Button label="저장" icon="pi pi-check" @click="saveEdit" />
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.two { grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); }
.praise { border-color: var(--p-green-300); background: color-mix(in srgb, var(--p-green-500) 7%, var(--p-content-background)); }
.boo { border-color: var(--p-orange-300); background: color-mix(in srgb, var(--p-orange-500) 7%, var(--p-content-background)); }
.hl-title { font-weight: 700; margin-bottom: 6px; display: flex; gap: 6px; align-items: center; }
.praise .hl-title { color: var(--p-green-600); }
.boo .hl-title { color: var(--p-orange-600); }
.hl { font-size: 14px; padding: 2px 0; }
.add { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.add .date { width: 150px; }
.add :deep(.amt) { width: 140px; }
.add .cat { width: 140px; }
.add .memo { flex: 1 1 160px; }
.cat-row { display: grid; gap: 3px; padding: 6px 0; font-size: 13px; }
.bar-track.prev { height: 4px; }
.day { display: flex; justify-content: space-between; font-size: 12px; color: var(--p-text-muted-color); padding: 10px 2px 4px; }
.item { display: flex; align-items: center; gap: 8px; padding: 7px 2px; border-radius: 6px; font-size: 14px; }
.item:hover { background: var(--p-content-hover-background); }
.item .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.item .amt { font-weight: 600; }
.tag { font-size: 10px; padding: 1px 5px; border-radius: 4px; background: var(--p-content-hover-background); color: var(--p-text-muted-color); }
@media (max-width: 1023px) {
  .add .date, .add .cat, .add :deep(.amt) { width: 100%; }
  .add > * { flex: 1 1 100%; }
}
</style>
