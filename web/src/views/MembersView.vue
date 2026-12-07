<script setup lang="ts">
import { ref, watch } from 'vue'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import ToggleSwitch from 'primevue/toggleswitch'
import Tag from 'primevue/tag'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import AdminGate from '@/components/AdminGate.vue'
import { api, type PublicMember } from '@/api'
import { useData } from '@/stores/data'

const data = useData()
const toast = useToast()
const confirm = useConfirm()
const rows = ref<(Partial<PublicMember> & { _k: number })[]>([])
const saving = ref(false)
let k = 1

watch(
  () => data.members,
  (m) => (rows.value = m.map((x) => ({ ...x, _k: k++ }))),
  { immediate: true },
)

function add() {
  rows.value.push({ name: '', role: '', color: '#7a6fd0', active: true, _k: k++ })
}
function move(i: number, d: number) {
  const j = i + d
  if (j < 0 || j >= rows.value.length) return
  const [x] = rows.value.splice(i, 1)
  rows.value.splice(j, 0, x)
}

async function save() {
  saving.value = true
  try {
    await api.saveMembers(rows.value.map(({ _k, ...r }) => r))
    await data.loadMembers()
    toast.add({ severity: 'success', summary: '저장했어요', life: 1500 })
  } catch (e) {
    toast.add({ severity: 'error', summary: '저장 실패', detail: (e as Error).message, life: 4000 })
  } finally {
    saving.value = false
  }
}

function resetPin(m: Partial<PublicMember>) {
  if (!m.id) return
  confirm.require({
    header: '개인 번호 초기화',
    message: `${m.name}의 개인 번호를 입장번호로 되돌릴까요? 다음에 열 때 입장번호를 넣고 새 번호를 정하게 돼요. 기존 기록은 그대로예요.`,
    acceptLabel: '초기화',
    rejectLabel: '취소',
    accept: async () => {
      try {
        await api.memberResetPin(m.id!)
        await data.loadMembers()
        toast.add({ severity: 'success', summary: `${m.name} 번호를 초기화했어요`, life: 2000 })
      } catch (e) {
        toast.add({ severity: 'error', summary: '초기화 실패', detail: (e as Error).message, life: 4000 })
      }
    },
  })
}
</script>

<template>
  <AdminGate title="구성원 관리">
    <div class="page">
      <div class="page-head">
        <div>
          <h1>구성원 관리</h1>
          <span class="muted small">개인 가계부 단위예요. 그만 쓰는 사람은 삭제 대신 '사용 안 함'으로 두면 기록이 보존돼요.</span>
        </div>
        <Button label="저장" icon="pi pi-check" :loading="saving" @click="save" />
      </div>

      <div class="card">
        <div v-for="(r, i) in rows" :key="r._k" class="line">
          <div class="order">
            <Button icon="pi pi-chevron-up" text rounded size="small" aria-label="위로" :disabled="i === 0" @click="move(i, -1)" />
            <Button icon="pi pi-chevron-down" text rounded size="small" aria-label="아래로" :disabled="i === rows.length - 1" @click="move(i, 1)" />
          </div>
          <input v-model="r.color" type="color" class="color" :aria-label="`${r.name} 색상`" />
          <InputText v-model="r.name" placeholder="이름 (예: 폴턍)" maxlength="20" size="small" class="name" />
          <InputText v-model="r.role" placeholder="역할 (예: 아빠)" maxlength="20" size="small" class="role" />
          <label class="row small"><ToggleSwitch v-model="r.active" /> 사용</label>
          <Tag
            v-if="r.id"
            :value="!r.has_pin ? '번호 미설정' : r.must_change ? '새 번호 필요' : '번호 설정됨'"
            :severity="!r.has_pin ? 'secondary' : r.must_change ? 'warn' : 'success'"
          />
          <Button v-if="r.id && r.has_pin" label="번호 초기화" icon="pi pi-refresh" size="small" severity="secondary" text @click="resetPin(r)" />
        </div>
        <Button label="구성원 추가" icon="pi pi-plus" text size="small" style="margin-top: 8px" @click="add" />
      </div>
      <div class="muted small">번호 초기화를 하면 그 사람의 개인 번호가 <b>입장번호</b>로 바뀌어요. 관리자도 개인 번호는 볼 수 없어요.</div>
    </div>
  </AdminGate>
</template>

<style scoped>
.line { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 8px 0; border-top: 1px solid var(--p-content-border-color); }
.line:first-child { border-top: 0; }
.order { display: flex; }
.color { width: 34px; height: 30px; border: 0; background: none; padding: 0; cursor: pointer; }
.name { width: 140px; }
.role { width: 120px; }
</style>
