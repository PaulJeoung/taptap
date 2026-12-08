<script setup lang="ts">
import AdminGate from '@/components/AdminGate.vue'
import MappingWizard from '@/components/MappingWizard.vue'
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Tag from 'primevue/tag'
import Message from 'primevue/message'
import Select from 'primevue/select'
import Button from 'primevue/button'
import ProgressBar from 'primevue/progressbar'
import { useToast } from 'primevue/usetoast'
import type { ImportReport } from '@core/types'
import type { ImportProfile } from '@core/profiles'
import { api, type ImportPreview, type ImportResult } from '@/api'
import { useData } from '@/stores/data'
import { num } from '@/utils/format'

/** 한 번에 최대 5개, 합계 5MB (화면에서 먼저 막고, 서버도 다시 확인) */
const MAX_FILES = 5
const MAX_TOTAL = 5 * 1024 * 1024
const OK_EXT = /\.(xlsx|xls|csv|txt|tsv|htm|html)$/i

const data = useData()
const toast = useToast()
const over = ref(false)
const input = ref<HTMLInputElement | null>(null)
const profiles = ref<ImportProfile[]>([])
const limitError = ref<string | null>(null)

interface Item {
  key: number
  file: File
  preview: ImportPreview | null
  loading: boolean
  profileId: string | null
  sourceId: string | null
  result: ImportResult | null
}
const items = ref<Item[]>([])
let seq = 1
const saving = ref(false)
const progress = ref<{ done: number; total: number; name: string } | null>(null)

onMounted(() => api.importProfiles().then((p) => (profiles.value = p)).catch(() => undefined))

const totalSize = computed(() => items.value.reduce((s, i) => s + i.file.size, 0))
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(2)}MB`
const kb = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))}KB` : mb(b))

function addFiles(list: FileList | File[] | null | undefined) {
  limitError.value = null
  const picked = [...(list ?? [])]
  const bad = picked.filter((f) => !OK_EXT.test(f.name))
  const ok = picked.filter((f) => OK_EXT.test(f.name))
  const next = [...items.value.map((i) => i.file), ...ok]
  const problems: string[] = []
  if (bad.length) problems.push(`지원하지 않는 파일: ${bad.map((f) => f.name).join(', ')} (엑셀·CSV만 가능)`)
  if (next.length > MAX_FILES) problems.push(`한 번에 최대 ${MAX_FILES}개까지 올릴 수 있어요. (선택 ${next.length}개)`)
  const total = next.reduce((s, f) => s + f.size, 0)
  if (total > MAX_TOTAL) problems.push(`파일 합계가 5MB를 넘어요. (${mb(total)}) 큰 파일: ${next.filter((f) => f.size > 1024 * 1024).map((f) => `${f.name} ${mb(f.size)}`).join(', ') || '-'}`)
  if (problems.length) {
    limitError.value = problems.join('\n')
    if (input.value) input.value.value = ''
    return
  }
  for (const f of ok) {
    const it: Item = { key: seq++, file: f, preview: null, loading: true, profileId: null, sourceId: null, result: null }
    items.value.push(it)
  }
  if (input.value) input.value.value = ''
  runPreviews()
}

/** 파일마다 하나씩 미리보기 (저장 안 함) */
async function runPreviews() {
  for (const it of items.value) if (it.loading) await preview(it)
}

async function preview(it: Item) {
  it.loading = true
  try {
    const p = await api.previewImport(it.file, it.profileId, it.sourceId)
    it.preview = p
    if (!it.profileId && p.profile_id) it.profileId = p.profile_id
    // 현금·계좌 양식은 기본으로 "현금" 결제수단 (행마다 결제방식은 양식의 '결제수단' 칸으로 구분)
    if (p.need_source && !it.sourceId && p.profile_id === 'manual_template') {
      it.sourceId = 'src_cash'
      return preview(it)
    }
  } catch (e) {
    it.preview = { file_name: it.file.name, error: (e as Error).message }
  } finally {
    it.loading = false
  }
}

function remove(it: Item) {
  items.value = items.value.filter((x) => x !== it)
}

const ready = (it: Item) => !!it.preview && !it.preview.unknown && !it.preview.error && !!it.profileId && (!it.preview.need_source || !!it.sourceId) && !it.result
const readyCount = computed(() => items.value.filter(ready).length)

const isReport = (r: ImportResult | null): r is ImportReport => !!r && !('error' in r)

async function saveAll() {
  const todo = items.value.filter(ready)
  if (!todo.length) return
  saving.value = true
  try {
    for (let i = 0; i < todo.length; i++) {
      progress.value = { done: i, total: todo.length, name: todo[i].file.name }
      try {
        todo[i].result = await api.importFile(todo[i].file, todo[i].profileId, todo[i].sourceId)
      } catch (e) {
        todo[i].result = { file_name: todo[i].file.name, error: (e as Error).message }
      }
    }
    await data.load()
    const added = todo.reduce((s, t) => s + (isReport(t.result) ? t.result.added : 0), 0)
    const failed = todo.filter((t) => !isReport(t.result)).length
    toast.add({ severity: failed ? 'warn' : 'success', summary: failed ? `저장 완료 (실패 ${failed}건)` : '저장 완료', detail: `새 거래 ${added}건`, life: 3500 })
  } finally {
    saving.value = false
    progress.value = null
  }
}

function clearDone() {
  items.value = items.value.filter((i) => !i.result)
}

function onDrop(e: DragEvent) {
  over.value = false
  addFiles(e.dataTransfer?.files)
}

// 칸 짝짓기
const wizardFor = ref<Item | null>(null)
async function onProfileSaved(profileId: string) {
  const it = wizardFor.value
  wizardFor.value = null
  profiles.value = await api.importProfiles()
  if (it) {
    it.profileId = profileId
    await preview(it)
  }
  toast.add({ severity: 'success', summary: '새 형식을 등록했어요', detail: '같은 형식 파일은 다음부터 자동으로 읽어요.', life: 3000 })
}

const profileOptions = (it: Item) => {
  const ids = new Set((it.preview?.candidates ?? []).map((c) => c.id))
  return [...profiles.value].sort((a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id))).map((p) => ({ label: `${p.name}${ids.has(p.id) ? ' ✓' : ''}`, value: p.id }))
}
const sourceOptions = computed(() => data.sources.filter((s) => s.active))

const fieldName: Record<string, string> = {
  amount: '금액', settle_date: '결제일', status: '상태', cancel_raw: '취소여부', installment_type: '할부구분',
  installment_months: '할부개월', points_used: '포인트', approved_time: '승인시각', approved_at: '승인일시',
  merchant_raw: '가맹점명', merchant_norm: '가맹점명(정리)', member_type: '본인/가족',
}

const EXPORTS = [
  { file: 'transactions.csv', label: '거래 CSV' },
  { file: 'transactions.json', label: '거래 JSON' },
  { file: 'categories.json', label: '업종 JSON' },
  { file: 'merchant_rules.json', label: '분류규칙 JSON' },
  { file: 'imports.json', label: '가져오기 이력 JSON' },
  { file: 'members.json', label: '구성원 JSON' },
  { file: 'settlements.json', label: '월 정산 JSON' },
  { file: 'payment_sources.json', label: '결제수단 JSON' },
  { file: 'schema.sql', label: 'DB 스키마 SQL' },
]
</script>

<template>
  <AdminGate title="가져오기 · 내보내기">
  <div class="page">
    <div class="page-head">
      <div>
        <h1>가져오기</h1>
        <span class="muted small">카드사·은행에서 내려받은 이용내역 파일(엑셀·CSV)이나 현금 양식을 올리세요. 기간이 겹쳐도 중복 없이 합쳐집니다.</span>
      </div>
      <div class="row">
        <a href="/api/import/template.csv" download="cash_template.csv" class="p-button p-button-secondary p-button-sm p-button-text exp"><i class="pi pi-download" /> 현금·계좌 양식</a>
        <RouterLink to="/sources" class="p-button p-button-secondary p-button-sm p-button-text exp"><i class="pi pi-credit-card" /> 결제수단</RouterLink>
      </div>
    </div>

    <div
      class="drop card"
      :class="{ over }"
      role="button"
      tabindex="0"
      @click="input?.click()"
      @keydown.enter="input?.click()"
      @dragover.prevent="over = true"
      @dragleave.prevent="over = false"
      @drop.prevent="onDrop"
    >
      <i class="pi pi-file-excel" style="font-size: 32px; color: #1d8f4e" />
      <div style="font-weight: 600">파일을 끌어다 놓거나 클릭해서 선택</div>
      <div class="muted small">엑셀(xlsx·xls)·CSV · 한 번에 최대 {{ MAX_FILES }}개 · 합계 5MB 이하 · 지금 {{ items.length }}개 / {{ mb(totalSize) }}</div>
      <input ref="input" type="file" accept=".xlsx,.xls,.csv,.txt,.tsv,.htm,.html" multiple hidden @change="addFiles(($event.target as HTMLInputElement).files)" />
    </div>
    <Message v-if="limitError" severity="warn" :closable="false"><span style="white-space: pre-line">{{ limitError }}</span></Message>

    <!-- 파일별 미리보기 -->
    <div v-for="it in items" :key="it.key" class="card fcard">
      <div class="card-title">
        <div style="min-width: 0">
          <h2 class="fname">{{ it.file.name }}</h2>
          <span class="muted small">{{ kb(it.file.size) }}<template v-if="it.preview?.format"> · {{ it.preview.format }}</template></span>
        </div>
        <div class="row">
          <Tag v-if="it.loading" value="읽는 중…" severity="secondary" />
          <Tag v-else-if="isReport(it.result)" value="저장됨" severity="success" icon="pi pi-check" />
          <Tag v-else-if="it.result" value="실패" severity="danger" />
          <Tag v-else-if="ready(it)" value="저장 준비됨" severity="info" />
          <Button v-if="!it.result" icon="pi pi-times" text rounded size="small" severity="secondary" aria-label="목록에서 빼기" @click="remove(it)" />
        </div>
      </div>

      <template v-if="it.result">
        <template v-if="isReport(it.result)">
          <div class="stats">
            <div><b class="num">{{ it.result.added }}</b><span>새 거래</span></div>
            <div><b class="num">{{ it.result.updated }}</b><span>갱신</span></div>
            <div><b class="num">{{ it.result.unchanged }}</b><span>중복(건너뜀)</span></div>
            <div><b class="num" :class="{ danger: it.result.invalid }">{{ it.result.invalid }}</b><span>오류</span></div>
          </div>
          <details v-if="it.result.changes.length" class="small">
            <summary>갱신된 거래 {{ it.result.changes.length }}건 보기</summary>
            <div v-for="c in it.result.changes" :key="c.tx_key" class="muted" style="margin-top: 4px">
              {{ c.tx_key }} — <span v-for="(v, k) in c.fields" :key="k">{{ fieldName[k] ?? k }}: {{ v.before ?? '없음' }} → {{ v.after ?? '없음' }}; </span>
            </div>
          </details>
        </template>
        <Message v-else severity="error" :closable="false" size="small">{{ 'error' in it.result ? it.result.error : '' }}</Message>
      </template>

      <template v-else-if="it.preview && !it.loading">
        <Message v-if="it.preview.error && !it.preview.unknown" severity="error" size="small" :closable="false">{{ it.preview.error }}</Message>
        <div v-if="it.preview.unknown" class="unknown">
          <Message severity="warn" size="small" :closable="false">처음 보는 형식이에요. 칸을 한 번 짝지어 주면 다음부터 자동으로 읽어요.</Message>
          <Button label="칸 짝짓기" icon="pi pi-sliders-h" size="small" @click="wizardFor = it" />
        </div>
        <template v-else-if="!it.preview.error">
          <div class="pick">
            <label class="grid" style="gap: 4px">
              <span class="small muted">형식</span>
              <Select v-model="it.profileId" :options="profileOptions(it)" option-label="label" option-value="value" size="small" @change="preview(it)" />
            </label>
            <label class="grid" style="gap: 4px">
              <span class="small muted">결제수단 <b v-if="it.preview.need_source" class="danger">*</b></span>
              <Select
                v-model="it.sourceId"
                :options="sourceOptions"
                option-label="name"
                option-value="id"
                :placeholder="it.preview.need_source ? '골라 주세요' : '카드 끝 4자리로 자동'"
                show-clear
                size="small"
                @change="preview(it)"
              />
            </label>
            <Button label="다른 형식으로 등록" text size="small" @click="wizardFor = it" />
          </div>
          <Message v-if="it.preview.need_source" severity="warn" size="small" :closable="false">어느 결제수단(카드·계좌)의 내역인지 골라 주세요. 같은 결제수단 파일끼리는 중복 없이 합쳐져요.</Message>
          <Message v-if="it.preview.new_sources?.length" severity="info" size="small" :closable="false">새 결제수단을 자동으로 등록해요: {{ it.preview.new_sources.join(', ') }}</Message>
          <Message v-if="it.preview.duplicate_file" severity="info" size="small" :closable="false">이미 가져온 적 있는 파일이에요. 바뀐 내용만 반영돼요.</Message>
          <Message v-if="it.preview.doc_type === 'statement'" severity="warn" size="small" :closable="false">청구서(명세서) 파일이에요. 같은 카드의 이용내역과 기간이 겹치면 같은 지출이 두 번 잡힐 수 있어요.</Message>
          <div class="sum">
            <span><b class="num">{{ it.preview.count }}</b>건</span>
            <span>합계 <b class="num">{{ num(it.preview.total ?? 0) }}</b>원</span>
            <span v-if="it.preview.period" class="muted num">{{ it.preview.period.from }} ~ {{ it.preview.period.to }}</span>
            <span v-if="it.preview.would" class="muted">저장하면: 새 {{ it.preview.would.added }} · 갱신 {{ it.preview.would.updated }} · 중복 {{ it.preview.would.unchanged }}</span>
            <Tag v-if="it.preview.validation?.ok === true" severity="success" value="요약과 일치" />
            <Tag v-else-if="it.preview.validation?.ok === false" severity="danger" value="요약과 불일치" />
          </div>
          <details class="small">
            <summary>처음 {{ it.preview.sample?.length }}건 보기</summary>
            <table class="sample">
              <tr v-for="(r, i) in it.preview.sample" :key="i">
                <td class="num muted">{{ r.date }} {{ r.time.slice(0, 5) }}</td>
                <td>{{ r.merchant }}</td>
                <td class="num right">{{ num(r.amount) }}</td>
                <td class="muted">{{ r.status === 'cancelled' ? '취소' : '' }}</td>
              </tr>
            </table>
          </details>
          <ul v-if="it.preview.errors?.length" class="small danger">
            <li v-for="e in it.preview.errors" :key="e">{{ e }}</li>
            <li v-if="(it.preview.error_count ?? 0) > it.preview.errors.length">외 {{ (it.preview.error_count ?? 0) - it.preview.errors.length }}건</li>
          </ul>
        </template>
      </template>
    </div>

    <div v-if="items.length" class="card row">
      <span class="small muted">저장 준비 {{ readyCount }} / {{ items.length }}개</span>
      <span class="spacer" />
      <div v-if="saving && progress" class="small" style="width: 260px">
        <ProgressBar :value="Math.round((progress.done / Math.max(1, progress.total)) * 100)" style="height: 8px" :show-value="false" />
        <div class="muted" style="margin-top: 4px">{{ progress.done + 1 }} / {{ progress.total }} 저장 중 · {{ progress.name }}</div>
      </div>
      <Button v-if="items.some((i) => i.result)" label="완료된 항목 지우기" text size="small" @click="clearDone" />
      <Button label="확인한 파일 저장" icon="pi pi-check" :disabled="!readyCount" :loading="saving" @click="saveAll" />
    </div>

    <MappingWizard
      :visible="!!wizardFor"
      :file-name="wizardFor?.file.name ?? ''"
      :sheets="wizardFor?.preview?.sheets ?? []"
      @close="wizardFor = null"
      @saved="onProfileSaved"
    />

    <div class="card">
      <div class="card-title"><h2>내보내기 (백업·DB import용)</h2><span class="muted small">저장된 최신 데이터로 바로 만들어져요</span></div>
      <div class="row">
        <a v-for="e in EXPORTS" :key="e.file" :href="`/api/export/${e.file}`" :download="e.file" class="p-button p-button-secondary p-button-sm p-button-outlined exp">
          <i class="pi pi-download" /> {{ e.label }}
        </a>
      </div>
    </div>

    <div class="card" style="padding: 0">
      <div style="padding: 12px 16px"><h2>가져오기 이력</h2></div>
      <DataTable :value="data.imports" size="small" paginator :rows="10">
        <template #empty><div class="empty">아직 가져온 파일이 없어요.</div></template>
        <Column header="일시" style="width: 150px"><template #body="{ data: r }"><span class="num small">{{ r.imported_at.slice(0, 16).replace('T', ' ') }}</span></template></Column>
        <Column field="file_name" header="파일" />
        <Column header="형식" style="width: 150px"><template #body="{ data: r }"><span class="small muted">{{ r.profile_name ?? '삼성카드 이용내역' }}</span></template></Column>
        <Column header="기간" style="width: 190px"><template #body="{ data: r }"><span class="small muted num">{{ r.period_from }} ~ {{ r.period_to }}</span></template></Column>
        <Column header="신규/갱신/중복" style="width: 120px"><template #body="{ data: r }"><span class="num">{{ r.added }} / {{ r.updated }} / {{ r.unchanged }}</span></template></Column>
        <Column header="검증" style="width: 70px">
          <template #body="{ data: r }"><i :class="r.validation.ok === false ? 'pi pi-times danger' : r.validation.ok ? 'pi pi-check success' : 'pi pi-minus muted'" /></template>
        </Column>
      </DataTable>
    </div>
  </div>
  </AdminGate>
</template>

<style scoped>
.drop {
  display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 30px 16px; cursor: pointer;
  border: 2px dashed var(--p-content-border-color); text-align: center;
}
.drop.over, .drop:hover { border-color: var(--p-primary-color); background: var(--p-highlight-background); }
.fcard { display: grid; gap: 8px; }
.fname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pick { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 10px; align-items: end; }
.unknown { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.sum { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; font-size: 14px; }
.sample { border-collapse: collapse; margin-top: 6px; font-size: 12px; }
.sample td { padding: 3px 8px; border-bottom: 1px solid var(--p-content-border-color); }
.stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.stats div { display: grid; text-align: center; background: var(--p-content-hover-background); border-radius: 8px; padding: 8px; }
.stats b { font-size: 20px; }
.stats span { font-size: 12px; color: var(--p-text-muted-color); }
.exp { text-decoration: none; display: inline-flex; gap: 6px; align-items: center; }
@media (max-width: 1023px) {
  .pick { grid-template-columns: 1fr; }
}
</style>
