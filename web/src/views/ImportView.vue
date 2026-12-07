<script setup lang="ts">
import AdminGate from '@/components/AdminGate.vue'
import { ref } from 'vue'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Tag from 'primevue/tag'
import Message from 'primevue/message'
import ProgressBar from 'primevue/progressbar'
import { useToast } from 'primevue/usetoast'
import type { ImportReport } from '@core/types'
import type { ImportResult } from '@/api'
import { useData } from '@/stores/data'
import { num } from '@/utils/format'

const data = useData()
const toast = useToast()
const over = ref(false)
const busy = ref(false)
const progress = ref<{ done: number; total: number; name: string } | null>(null)
const results = ref<ImportResult[]>([])
const input = ref<HTMLInputElement | null>(null)

const isReport = (r: ImportResult): r is ImportReport => !('error' in r)

async function upload(list: FileList | File[] | null | undefined) {
  const files = [...(list ?? [])].filter((f) => /\.xlsx?$/i.test(f.name))
  if (files.length === 0) {
    toast.add({ severity: 'warn', summary: '엑셀(.xlsx) 파일을 선택해 주세요', life: 2500 })
    return
  }
  busy.value = true
  try {
    results.value = await data.importFiles(files, (done, total, name) => (progress.value = { done, total, name }))
    const added = results.value.filter(isReport).reduce((s, r) => s + r.added, 0)
    const failed = results.value.length - results.value.filter(isReport).length
    toast.add({ severity: failed ? 'warn' : 'success', summary: failed ? `가져오기 완료 (실패 ${failed}건)` : '가져오기 완료', detail: `새 거래 ${added}건`, life: 3500 })
  } catch (e) {
    toast.add({ severity: 'error', summary: '가져오기 실패', detail: (e as Error).message, life: 5000 })
  } finally {
    busy.value = false
    progress.value = null
    if (input.value) input.value.value = ''
  }
}

function onDrop(e: DragEvent) {
  over.value = false
  upload(e.dataTransfer?.files)
}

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
  { file: 'schema.sql', label: 'DB 스키마 SQL' },
]
</script>

<template>
  <AdminGate title="가져오기 · 내보내기">
  <div class="page">
    <div class="page-head">
      <div>
        <h1>가져오기</h1>
        <span class="muted small">삼성카드 홈페이지 › 이용내역 조회 › 엑셀 다운로드 파일을 그대로 올리세요. 기간이 겹쳐도 중복 없이 합쳐집니다.</span>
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
      <div style="font-weight: 600">엑셀 파일을 끌어다 놓거나 클릭해서 선택</div>
      <div class="muted small">.xlsx · 여러 개 동시 가능 · 최대 6MB</div>
      <div v-if="busy && progress" class="small" style="width: 100%; max-width: 360px">
        <ProgressBar :value="Math.round((progress.done / Math.max(1, progress.total)) * 100)" style="height: 8px" :show-value="false" />
        <div class="muted" style="margin-top: 6px">{{ progress.done + 1 > progress.total ? '마무리 중…' : `${progress.done + 1} / ${progress.total} 처리 중 · ${progress.name}` }}</div>
      </div>
      <input ref="input" type="file" accept=".xlsx,.xls" multiple hidden @change="upload(($event.target as HTMLInputElement).files)" />
    </div>

    <div v-for="(r, i) in results" :key="i" class="card">
      <template v-if="isReport(r)">
        <div class="card-title">
          <h2>{{ r.file_name }}</h2>
          <Tag v-if="r.validation.ok === true" severity="success" value="요약 시트와 일치" icon="pi pi-check" />
          <Tag v-else-if="r.validation.ok === false" severity="danger" value="요약 시트와 불일치" icon="pi pi-exclamation-triangle" />
        </div>
        <Message v-if="r.duplicate_file" severity="info" :closable="false" size="small">이미 가져온 적 있는 파일이에요. 바뀐 내용만 반영했어요.</Message>
        <div class="stats">
          <div><b class="num">{{ r.added }}</b><span>새 거래</span></div>
          <div><b class="num">{{ r.updated }}</b><span>갱신</span></div>
          <div><b class="num">{{ r.unchanged }}</b><span>중복(건너뜀)</span></div>
          <div><b class="num" :class="{ danger: r.invalid }">{{ r.invalid }}</b><span>오류</span></div>
        </div>
        <div class="muted small">
          시트 {{ r.sheets.join(', ') }} · 조회기간 {{ r.period_from }} ~ {{ r.period_to }} · 파일 합계 {{ num(r.validation.actual_total) }}원 / {{ r.validation.actual_count }}건
          <template v-if="r.validation.expected_total !== null"> (요약: {{ num(r.validation.expected_total) }}원 / {{ r.validation.expected_count }}건)</template>
        </div>
        <ul v-if="r.errors.length" class="small danger">
          <li v-for="e in r.errors" :key="e">{{ e }}</li>
        </ul>
        <details v-if="r.changes.length" class="small" style="margin-top: 8px">
          <summary>갱신된 거래 {{ r.changes.length }}건 보기</summary>
          <div v-for="c in r.changes" :key="c.tx_key" class="muted" style="margin-top: 4px">
            {{ c.tx_key }} —
            <span v-for="(v, k) in c.fields" :key="k">{{ fieldName[k] ?? k }}: {{ v.before ?? '없음' }} → {{ v.after ?? '없음' }}; </span>
          </div>
        </details>
      </template>
      <Message v-else severity="error" :closable="false">{{ r.file_name }}: {{ r.error }}</Message>
    </div>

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
  display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 36px 16px; cursor: pointer;
  border: 2px dashed var(--p-content-border-color); text-align: center;
}
.drop.over, .drop:hover { border-color: var(--p-primary-color); background: var(--p-highlight-background); }
.stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 8px 0; }
.stats div { display: grid; text-align: center; background: var(--p-content-hover-background); border-radius: 8px; padding: 8px; }
.stats b { font-size: 20px; }
.stats span { font-size: 12px; color: var(--p-text-muted-color); }
.exp { text-decoration: none; display: inline-flex; gap: 6px; align-items: center; }
</style>
