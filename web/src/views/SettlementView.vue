<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Select from 'primevue/select'
import Button from 'primevue/button'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import Dialog from 'primevue/dialog'
import Message from 'primevue/message'
import Chart from 'primevue/chart'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import type { Settlement, SettlementItem, SettlementSection } from '@core/types'
import { arrangeSections, LAYOUT_COLUMNS, mergeLayout, reflowColumns, SECTION_LABEL, sectionKey, settlementTotals, settlementToText, type SettlementCheck } from '@core/family'
import { VueDraggable } from 'vue-draggable-plus'
import { addMonths } from '@core/dateUtil'
import { api } from '@/api'
import { useData } from '@/stores/data'
import { useSession } from '@/stores/session'
import { useChartTheme } from '@/composables/useChartTheme'
import KpiCard from '@/components/KpiCard.vue'
import SettlementAnalysis from '@/components/SettlementAnalysis.vue'
import SelectButton from 'primevue/selectbutton'
import { manwon, num, signedPct, won } from '@/utils/format'

type Draft = Omit<SettlementItem, 'id'> & { key: number }

const data = useData()
const session = useSession()
const toast = useToast()
const confirm = useConfirm()
const theme = useChartTheme()

const list = ref<Settlement[]>([])
const month = ref<string>(data.today.slice(0, 7))
const draft = ref<Draft[]>([])
const memo = ref('')
const editing = ref(false)
const tab = ref<'records' | 'analysis'>('records')
const dirty = ref(false)
const saving = ref(false)
let keySeq = 1

const SECTION_NAMES: Record<SettlementSection, string> = { ...SECTION_LABEL, member: '구성원', other: '기타 지출' }
const SECTION_COLOR: Record<SettlementSection, string> = {
  income: '#1baf7a', loan: '#e34948', saving: '#2a78d6', common: '#eda100', member: '#7a6fd0', other: '#a8a59a', balance: '#3aa0b8',
}

async function loadList() {
  list.value = await api.settlements()
  if (!list.value.some((s) => s.month === month.value) && list.value[0]) month.value = list.value[0].month
  applyMonth()
}
onMounted(() => loadList().catch((e) => toast.add({ severity: 'error', summary: '불러오지 못했어요', detail: (e as Error).message, life: 4000 })))

const current = computed(() => list.value.find((s) => s.month === month.value) ?? null)
const prevOf = (m: string) => list.value.filter((s) => s.month < m).sort((a, b) => b.month.localeCompare(a.month))[0] ?? null

function toDraft(items: SettlementItem[]): Draft[] {
  return items.map((i) => ({ ...i, key: keySeq++ }))
}
function applyMonth() {
  draft.value = toDraft(current.value?.items ?? [])
  memo.value = current.value?.memo ?? ''
  dirty.value = false
}
watch(month, applyMonth)

const monthOptions = computed(() => {
  const set = new Set([...list.value.map((s) => s.month), month.value, data.today.slice(0, 7)])
  return [...set].sort().reverse().map((m) => ({ label: `${m.slice(0, 4)}년 ${Number(m.slice(5))}월${list.value.some((s) => s.month === m) ? '' : ' (새로 작성)'}`, value: m }))
})

const totals = computed(() => settlementTotals(draft.value.map((d) => ({ ...d, id: '' }))))
const prevTotals = computed(() => {
  const p = prevOf(month.value)
  return p ? settlementTotals(p.items) : null
})
const diff = (cur: number, prev?: number | null) => (prev ? (cur - prev) / prev : null)

/** 섹션(라벨) 단위 묶음, 저장 순서 유지 */
type Group = { key: string; size: number; section: SettlementSection; label: string; member_id: string | null; items: Draft[] }
const groups = computed<Group[]>(() => {
  const m = new Map<string, Group>()
  for (const d of [...draft.value].sort((a, b) => a.sort - b.sort)) {
    const k = sectionKey(d)
    if (!m.has(k)) m.set(k, { key: k, size: 0, section: d.section, label: d.section_label, member_id: d.member_id, items: [] })
    const g = m.get(k)!
    g.items.push(d)
    g.size = g.items.length
  }
  return [...m.values()]
})

// ── 카드 배치 (저장된 배치를 모든 달에 적용) ──
const savedLayout = ref<string[][] | null>(null)
const arranging = ref(false)
const work = ref<string[][]>([])
const layoutSaving = ref(false)

// 화면 폭에 따른 열 수: 데스크탑 4열, 태블릿 2열, 휴대폰 1열
const width = ref(window.innerWidth)
const onResize = () => (width.value = window.innerWidth)
window.addEventListener('resize', onResize)
onBeforeUnmount(() => window.removeEventListener('resize', onResize))
const colCount = computed(() => (width.value >= 1024 ? LAYOUT_COLUMNS : width.value >= 700 ? 2 : 1))

const boardCols = computed(() => arrangeSections(groups.value, savedLayout.value, LAYOUT_COLUMNS))
const displayCols = computed(() => (colCount.value === LAYOUT_COLUMNS ? boardCols.value : reflowColumns(boardCols.value, colCount.value)))
const groupByKey = computed(() => new Map(groups.value.map((g) => [g.key, g])))

function startArrange() {
  work.value = boardCols.value.map((c) => c.map((g) => g.key))
  arranging.value = true
}
async function saveLayout(columns: string[][] | null) {
  layoutSaving.value = true
  try {
    const r = await api.saveSettlementLayout(columns)
    savedLayout.value = r.columns
    arranging.value = false
    toast.add({ severity: 'success', summary: columns ? '배치를 저장했어요' : '기본 배치로 되돌렸어요', detail: '모든 달에 같은 배치로 보여요.', life: 2000 })
  } catch (e) {
    toast.add({ severity: 'error', summary: '배치 저장 실패', detail: (e as Error).message, life: 4000 })
  } finally {
    layoutSaving.value = false
  }
}
const finishArrange = () => saveLayout(mergeLayout(work.value, savedLayout.value))
onMounted(() => api.settlementLayout().then((r) => (savedLayout.value = r.columns)).catch(() => undefined))
const prevLabelTotal = (label: string) => prevTotals.value?.byLabel.find((x) => x.label === label)?.total ?? null

function touch() {
  dirty.value = true
}
function resort() {
  draft.value.forEach((d, i) => (d.sort = i))
}

function addItem(g: { section: SettlementSection; label: string; member_id: string | null; items: Draft[] }) {
  const last = g.items[g.items.length - 1]
  const idx = last ? draft.value.indexOf(last) + 1 : draft.value.length
  draft.value.splice(idx, 0, { key: keySeq++, section: g.section, section_label: g.label, member_id: g.member_id, name: '', amount: 0, balance: null, note: '', sort: 0, source: 'manual' })
  resort()
  touch()
}
function removeItem(d: Draft) {
  draft.value = draft.value.filter((x) => x !== d)
  resort()
  touch()
}
function removeGroup(label: string, section: SettlementSection) {
  draft.value = draft.value.filter((x) => !(x.section_label === label && x.section === section))
  resort()
  touch()
}

// 섹션 추가
const newSection = ref<SettlementSection>('common')
const newMember = ref<string | null>(null)
const newLabel = ref('')
const SECTION_OPTIONS = (Object.keys(SECTION_NAMES) as SettlementSection[]).map((k) => ({ label: SECTION_NAMES[k], value: k }))
function addGroup() {
  let label = newLabel.value.trim()
  let memberId: string | null = null
  if (newSection.value === 'member') {
    const mem = data.activeMembers.find((m) => m.id === newMember.value)
    if (!mem) return void toast.add({ severity: 'warn', summary: '구성원을 고르세요', life: 2000 })
    label = mem.name
    memberId = mem.id
  } else if (!label) label = SECTION_NAMES[newSection.value]
  if (groups.value.some((g) => g.label === label && g.section === newSection.value)) return void toast.add({ severity: 'warn', summary: '같은 섹션이 이미 있어요', life: 2000 })
  draft.value.push({ key: keySeq++, section: newSection.value, section_label: label, member_id: memberId, name: newSection.value === 'member' ? '합계' : '', amount: 0, balance: null, note: '', sort: 0, source: 'manual' })
  resort()
  touch()
  newLabel.value = ''
}

// 텍스트 붙여넣기
const pasteOpen = ref(false)
const pasteText = ref('')
const parsed = ref<{ month: string | null; checks: SettlementCheck[]; warnings: string[]; items: SettlementItem[] } | null>(null)
const parseMonth = ref('')
async function runParse() {
  try {
    const r = await api.parseSettlement(pasteText.value)
    parsed.value = r
    parseMonth.value = r.month ?? month.value
  } catch (e) {
    toast.add({ severity: 'error', summary: '읽지 못했어요', detail: (e as Error).message, life: 4000 })
  }
}
function applyParsed() {
  if (!parsed.value) return
  if (!/^\d{4}-\d{2}$/.test(parseMonth.value)) return void toast.add({ severity: 'warn', summary: '정산 월을 확인해 주세요', life: 2000 })
  month.value = parseMonth.value
  // watch(month) 가 draft 를 덮어쓰므로 다음 틱에 반영
  setTimeout(() => {
    draft.value = toDraft(parsed.value!.items)
    dirty.value = true
    editing.value = true
    pasteOpen.value = false
    pasteText.value = ''
    parsed.value = null
    toast.add({ severity: 'info', summary: '붙여넣기 내용을 채웠어요', detail: '확인 후 저장을 눌러 주세요.', life: 3000 })
  })
}

// 반자동 채우기
function copyPrev() {
  const p = prevOf(month.value)
  if (!p) return void toast.add({ severity: 'warn', summary: '이전 달 정산이 없어요', life: 2000 })
  draft.value = toDraft(p.items.map((i) => ({ ...i, source: 'manual' as const })))
  touch()
  editing.value = true
  toast.add({ severity: 'info', summary: `${p.month} 정산 구성을 복사했어요`, detail: '금액을 이번 달에 맞게 고쳐 주세요.', life: 3000 })
}

async function fillFromCard() {
  const s = await api.suggestSettlement(month.value)
  let changed = 0
  const commonGroup = groups.value.find((g) => g.section === 'common')
  const label = commonGroup?.label ?? '공동'
  for (const c of s.common) {
    const hit = draft.value.find((d) => d.section === 'common' && d.name === c.name)
    if (hit) {
      hit.amount = c.amount
      hit.source = 'card'
    } else draft.value.push({ key: keySeq++, section: 'common', section_label: label, member_id: null, name: c.name, amount: c.amount, balance: null, note: '', sort: 999, source: 'card' })
    changed++
  }
  resort()
  touch()
  editing.value = true
  toast.add({ severity: 'info', summary: `카드 내역으로 공동 ${changed}개 항목을 채웠어요`, detail: '관리비·경조사처럼 카드 밖 지출은 직접 확인해 주세요.', life: 4000 })
}

async function fillFromLedger() {
  const s = await api.suggestSettlement(month.value)
  const skipped: string[] = []
  let changed = 0
  for (const mm of s.members) {
    if (mm.amount <= 0) continue
    const items = draft.value.filter((d) => d.section === 'member' && d.member_id === mm.member_id)
    if (items.length > 1) {
      skipped.push(mm.name)
      continue
    }
    if (items.length === 1) {
      items[0].amount = mm.amount
      items[0].source = 'ledger'
    } else draft.value.push({ key: keySeq++, section: 'member', section_label: mm.name, member_id: mm.member_id, name: '합계', amount: mm.amount, balance: null, note: '', sort: 999, source: 'ledger' })
    changed++
  }
  resort()
  touch()
  editing.value = true
  toast.add({
    severity: 'info',
    summary: `개인 가계부 합계로 ${changed}명을 채웠어요`,
    detail: skipped.length ? `${skipped.join(', ')}: 항목이 여러 개라 건너뛰었어요.` : undefined,
    life: 4000,
  })
}

async function save() {
  const bad = draft.value.find((d) => !d.name.trim())
  if (bad) return void toast.add({ severity: 'warn', summary: '이름이 빈 항목이 있어요', detail: bad.section_label, life: 3000 })
  saving.value = true
  try {
    await api.saveSettlement(month.value, memo.value, draft.value.map(({ key: _k, ...d }) => d))
    await loadList()
    editing.value = false
    toast.add({ severity: 'success', summary: '저장했어요', life: 1500 })
  } catch (e) {
    toast.add({ severity: 'error', summary: '저장 실패', detail: (e as Error).message, life: 4000 })
  } finally {
    saving.value = false
  }
}

function removeMonth() {
  confirm.require({
    message: `${month.value} 정산을 삭제할까요? 되돌릴 수 없어요.`,
    header: '정산 삭제',
    acceptLabel: '삭제',
    rejectLabel: '취소',
    accept: async () => {
      await api.deleteSettlement(month.value)
      await loadList()
    },
  })
}

async function copyText() {
  const text = settlementToText(month.value, draft.value.map((d) => ({ ...d, id: '' })))
  await navigator.clipboard.writeText(text)
  toast.add({ severity: 'success', summary: '정산 텍스트를 복사했어요', life: 1500 })
}

// 추이 (최근 12개월)
const trend = computed(() => {
  const months = list.value.map((s) => s.month).sort().slice(-12)
  const t = months.map((m) => settlementTotals(list.value.find((s) => s.month === m)!.items))
  return {
    labels: months.map((m) => `${Number(m.slice(5))}월`),
    datasets: [
      { label: '수입', data: t.map((x) => x.income), backgroundColor: '#1baf7a', borderRadius: 4, maxBarThickness: 18 },
      { label: '지출', data: t.map((x) => x.expense), backgroundColor: '#e34948', borderRadius: 4, maxBarThickness: 18 },
    ],
  }
})
const chartOpts = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend: { labels: { color: theme.value.text } }, tooltip: { callbacks: { label: (c: { dataset: { label: string }; raw: unknown }) => `${c.dataset.label} ${num(Number(c.raw))}원` } } },
  scales: {
    x: { grid: { display: false }, ticks: { color: theme.value.text } },
    y: { grid: { color: theme.value.grid }, ticks: { color: theme.value.text, callback: (v: number | string) => manwon(Number(v)) } },
  },
}))

const prevMonthLabel = computed(() => prevOf(month.value)?.month ?? null)
watch(month, () => {
  editing.value = false
  arranging.value = false
})
const canEdit = computed(() => session.admin)
const nextMonth = () => (month.value = addMonths(`${month.value}-01`, 1).slice(0, 7))
const prevMonth = () => (month.value = addMonths(`${month.value}-01`, -1).slice(0, 7))
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div class="row">
        <Button icon="pi pi-chevron-left" text rounded aria-label="이전 달" @click="prevMonth" />
        <Select v-model="month" :options="monthOptions" option-label="label" option-value="value" />
        <Button icon="pi pi-chevron-right" text rounded aria-label="다음 달" @click="nextMonth" />
      </div>
      <div class="row">
        <SelectButton v-model="tab" :options="[{ label: '기록', value: 'records' }, { label: '분석', value: 'analysis' }]" option-label="label" option-value="value" :allow-empty="false" size="small" />
        <Button label="텍스트 복사" icon="pi pi-copy" severity="secondary" size="small" text @click="copyText" />
        <template v-if="tab === 'records' && draft.length && !editing">
          <Button v-if="!arranging" label="배치 바꾸기" icon="pi pi-th-large" size="small" severity="secondary" text @click="startArrange" />
          <template v-else>
            <Button label="기본 배치로" size="small" text severity="secondary" :disabled="layoutSaving" @click="saveLayout(null)" />
            <Button label="취소" size="small" text :disabled="layoutSaving" @click="arranging = false" />
            <Button label="완료" icon="pi pi-check" size="small" :loading="layoutSaving" @click="finishArrange" />
          </template>
        </template>
        <template v-if="canEdit && tab === 'records' && !arranging">
          <Button v-if="!editing" label="편집" icon="pi pi-pencil" size="small" @click="editing = true" />
          <Button v-else label="저장" icon="pi pi-check" size="small" :loading="saving" :disabled="!dirty" @click="save" />
        </template>
        <span v-else-if="!canEdit" class="muted small"><i class="pi pi-lock" /> 입력은 관리 모드에서</span>
      </div>
    </div>

    <SettlementAnalysis v-if="tab === 'analysis'" :list="list" :month="month" />

    <template v-else>
    <div v-if="canEdit && editing" class="card tools">
      <Button label="카톡 정산 붙여넣기" icon="pi pi-clipboard" size="small" @click="pasteOpen = true" />
      <Button label="지난달 구성 복사" icon="pi pi-clone" size="small" severity="secondary" @click="copyPrev" />
      <Button label="카드로 공동 채우기" icon="pi pi-credit-card" size="small" severity="secondary" @click="fillFromCard" />
      <Button label="가계부로 개인 채우기" icon="pi pi-user" size="small" severity="secondary" @click="fillFromLedger" />
      <span class="spacer" />
      <Button v-if="current" label="이 달 삭제" icon="pi pi-trash" size="small" severity="danger" text @click="removeMonth" />
      <Button label="편집 취소" size="small" text @click="(editing = false), applyMonth()" />
    </div>

    <div v-if="draft.length === 0" class="card empty">
      <p>{{ month }} 정산이 아직 없어요.</p>
      <p v-if="canEdit" class="small">편집 › "카톡 정산 붙여넣기"로 와이프가 보내준 글을 그대로 넣거나, "지난달 구성 복사"로 시작하세요.</p>
      <p v-else class="small">관리 모드에서 입력할 수 있어요.</p>
    </div>

    <template v-else>
      <div class="kpis">
        <KpiCard label="수입" :value="won(totals.income)" :sub="prevTotals ? `전월 대비 ${signedPct(diff(totals.income, prevTotals.income))}` : undefined" />
        <KpiCard label="지출 (대출·저축 포함)" :value="won(totals.expense)" :sub="prevTotals ? `전월 대비 ${signedPct(diff(totals.expense, prevTotals.expense))}` : undefined" />
        <KpiCard label="수지" :value="won(totals.net)" :sub-class="totals.net < 0 ? 'danger' : 'success'" :sub="totals.net < 0 ? '적자' : '흑자'" />
        <KpiCard v-if="totals.loanBalance" label="대출 잔액" :value="won(totals.loanBalance)" :sub="prevTotals?.loanBalance ? `전월보다 ${won(prevTotals.loanBalance - totals.loanBalance)} 줄었어요` : undefined" />
        <KpiCard v-if="totals.assets" label="통장 잔액 합계" :value="won(totals.assets)" :sub="prevTotals?.assets ? `전월 대비 ${signedPct(diff(totals.assets, prevTotals.assets))}` : undefined" />
      </div>

      <div v-if="arranging" class="arrange-hint muted small"><i class="pi pi-arrows-alt" /> 카드를 끌어서 원하는 열·순서로 옮기고 "완료"를 누르세요. 모든 달에 같은 배치가 적용돼요.</div>
      <div v-if="arranging" class="board arrange">
        <VueDraggable v-for="(_, ci) in work" :key="ci" v-model="work[ci]" group="settlement-sections" :animation="150" ghost-class="ghost" class="col drop">
          <div v-for="k in work[ci]" :key="k" class="card mini" :style="{ borderLeftColor: SECTION_COLOR[groupByKey.get(k)?.section ?? 'other'] }">
            <i class="pi pi-bars muted" />
            <b>{{ groupByKey.get(k)?.label ?? k }}</b>
            <span class="muted small">{{ groupByKey.get(k)?.items.length ?? 0 }}항목</span>
            <span class="spacer" />
            <span class="num small">{{ num((groupByKey.get(k)?.items ?? []).reduce((s, x) => s + x.amount, 0)) }}</span>
          </div>
        </VueDraggable>
      </div>

      <div v-else class="board" :style="{ gridTemplateColumns: `repeat(${colCount}, minmax(0, 1fr))` }">
        <div v-for="(col, ci) in displayCols" :key="ci" class="col">
            <div v-for="g in col" :key="g.key" class="card sec" :style="{ borderTopColor: SECTION_COLOR[g.section] }">
              <div class="card-title">
                <h2>
                  {{ g.label }}
                  <span class="kind" :style="{ color: SECTION_COLOR[g.section] }">{{ SECTION_NAMES[g.section] }}</span>
                </h2>
                <div class="right">
                  <div class="num" style="font-weight: 700">{{ won(g.items.reduce((s, x) => s + x.amount, 0)) }}</div>
                  <div v-if="prevLabelTotal(g.label) !== null" class="small muted">전월 {{ num(prevLabelTotal(g.label)!) }}</div>
                </div>
              </div>

              <table v-if="!editing" class="tbl">
                <tr v-for="d in g.items" :key="d.key">
                  <td>{{ d.name }} <span v-if="d.note" class="muted small">({{ d.note }})</span></td>
                  <td class="right num">
                    {{ num(d.amount) }}
                    <div v-if="d.balance !== null" class="muted small">잔액 {{ num(d.balance) }}</div>
                  </td>
                </tr>
              </table>

              <div v-else class="edit">
                <div v-for="d in g.items" :key="d.key" class="erow">
                  <InputText v-model="d.name" placeholder="항목" size="small" class="en" @input="touch" />
                  <InputNumber v-model="d.amount" locale="ko-KR" size="small" class="ea" @input="touch" />
                  <InputNumber v-if="g.section === 'loan'" v-model="d.balance" placeholder="잔액" locale="ko-KR" size="small" class="ea" @input="touch" />
                  <InputText v-model="d.note" placeholder="메모" size="small" class="enote" @input="touch" />
                  <span v-if="d.source !== 'manual'" class="src">{{ { text: '붙여넣기', card: '카드', ledger: '가계부', manual: '' }[d.source] }}</span>
                  <Button icon="pi pi-times" text rounded size="small" severity="secondary" aria-label="항목 삭제" @click="removeItem(d)" />
                </div>
                <div class="row">
                  <Button label="항목 추가" icon="pi pi-plus" text size="small" @click="addItem(g)" />
                  <span class="spacer" />
                  <Button label="섹션 삭제" text size="small" severity="danger" @click="removeGroup(g.label, g.section)" />
                </div>
              </div>
            </div>
        </div>
      </div>

      <div v-if="editing" class="card row">
        <span class="small muted">섹션 추가</span>
        <Select v-model="newSection" :options="SECTION_OPTIONS" option-label="label" option-value="value" size="small" style="width: 130px" />
        <Select v-if="newSection === 'member'" v-model="newMember" :options="data.activeMembers" option-label="name" option-value="id" placeholder="구성원" size="small" style="width: 130px" />
        <InputText v-else v-model="newLabel" :placeholder="SECTION_NAMES[newSection]" size="small" style="width: 140px" />
        <Button label="추가" icon="pi pi-plus" size="small" severity="secondary" @click="addGroup" />
      </div>

      <div class="card">
        <div class="card-title"><h2>메모</h2></div>
        <Textarea v-if="editing" v-model="memo" rows="2" auto-resize fluid maxlength="500" @input="touch" />
        <div v-else class="muted">{{ memo || '없음' }}</div>
      </div>
    </template>

    <div v-if="list.length > 1" class="card">
      <div class="card-title"><h2>월별 수입·지출</h2><span v-if="prevMonthLabel" class="muted small">비교 기준: {{ prevMonthLabel }}</span></div>
      <div class="chart-box" style="height: 240px"><Chart type="bar" :data="trend" :options="chartOpts" style="height: 100%" /></div>
    </div>

    </template>

    <Dialog v-model:visible="pasteOpen" modal header="카톡 정산 붙여넣기" :style="{ width: '560px', maxWidth: '96vw' }">
      <div class="grid">
        <div class="muted small">와이프가 보내준 정산 글을 그대로 붙여 넣으세요. 쉼표 없는 숫자는 만원 단위로 읽어요 (예: 300 → 300만원, 412,300 → 412,300원).</div>
        <Textarea v-model="pasteText" rows="10" fluid placeholder="<3월 정산>&#10;&#10;*수입 3,500,000&#10;월급 300&#10;부수입 500,000&#10;..." @input="parsed = null" />
        <Button label="읽기" icon="pi pi-search" :disabled="!pasteText.trim()" @click="runParse" />
        <template v-if="parsed">
          <div class="row">
            <span class="small">정산 월</span>
            <input v-model="parseMonth" type="month" class="p-inputtext" />
          </div>
          <div class="checks">
            <div v-for="c in parsed.checks" :key="c.label" class="check">
              <i :class="c.ok === null ? 'pi pi-minus muted' : c.ok ? 'pi pi-check success' : 'pi pi-times danger'" />
              <b>{{ c.label }}</b>
              <span class="num small">항목 합 {{ num(c.itemSum) }}</span>
              <span v-if="c.headerTotal !== null" class="num small muted">/ 적힌 합계 {{ num(c.headerTotal) }}</span>
            </div>
          </div>
          <Message v-for="w in parsed.warnings" :key="w" severity="warn" size="small" :closable="false">{{ w }}</Message>
        </template>
      </div>
      <template #footer>
        <Button label="닫기" text severity="secondary" @click="pasteOpen = false" />
        <Button label="이 내용으로 채우기" icon="pi pi-check" :disabled="!parsed" @click="applyParsed" />
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.tools { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.board { display: grid; gap: 12px; align-items: start; }
.board .col { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.board.arrange { grid-template-columns: repeat(4, minmax(220px, 1fr)); overflow-x: auto; }
.sec .card-title { flex-wrap: wrap; align-items: flex-start; }
.sec .card-title h2 { white-space: nowrap; }
.mini b, .mini .small { white-space: nowrap; }
.mini b { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.col.drop { min-height: 120px; padding: 8px; border: 2px dashed var(--p-content-border-color); border-radius: 12px; }
.mini { display: flex; align-items: center; gap: 8px; padding: 10px 12px; cursor: grab; border-left: 4px solid; border-radius: 0 10px 10px 0; touch-action: none; user-select: none; }
.mini:active { cursor: grabbing; }
.ghost { opacity: 0.4; }
.arrange-hint { padding: 0 4px; }
.sec { border-top: 3px solid; border-radius: 0 0 12px 12px; }
.kind { font-size: 11px; font-weight: 600; margin-left: 6px; }
.tbl { width: 100%; border-collapse: collapse; font-size: 14px; }
.tbl td { padding: 5px 0; border-top: 1px solid var(--p-content-border-color); vertical-align: top; }
.tbl tr:first-child td { border-top: 0; }
.edit { display: grid; gap: 6px; }
.erow { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.erow .en { flex: 1 1 100px; min-width: 80px; }
.erow :deep(.ea) { width: 120px; }
.erow :deep(.ea input) { width: 100%; text-align: right; }
.erow .enote { width: 110px; }
.src { font-size: 10px; padding: 1px 5px; border-radius: 4px; background: var(--p-highlight-background); color: var(--p-highlight-color); }
.checks { display: grid; gap: 4px; }
.check { display: flex; gap: 8px; align-items: center; font-size: 13px; }
</style>
