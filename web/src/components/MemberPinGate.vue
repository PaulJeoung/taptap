<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Password from 'primevue/password'
import Button from 'primevue/button'
import Message from 'primevue/message'
import { api, ApiError, type PublicMember } from '@/api'
import { useData } from '@/stores/data'

/**
 * 개인 가계부 잠금 화면
 *  - 번호 없음: 본인이 새 번호 정하기
 *  - 초기화됨: 입장번호 + 새 번호
 *  - 그 외: 본인 번호 입력
 */
const props = defineProps<{ member: PublicMember }>()
const emit = defineEmits<{ unlocked: [] }>()
const data = useData()

type Mode = 'unlock' | 'setup' | 'reset'
const forceReset = ref(false)
const mode = computed<Mode>(() => (!props.member.has_pin ? 'setup' : props.member.must_change || forceReset.value ? 'reset' : 'unlock'))
const pin = ref('')
const current = ref('')
const next = ref('')
const confirm = ref('')
const busy = ref(false)
const error = ref<string | null>(null)

watch(
  () => props.member.id,
  () => {
    pin.value = current.value = next.value = confirm.value = ''
    error.value = null
    forceReset.value = false
  },
)

const valid = (v: string) => /^[0-9]{4,12}$/.test(v)

async function submit() {
  error.value = null
  try {
    busy.value = true
    if (mode.value === 'unlock') {
      if (!pin.value) return void (error.value = '번호를 입력해 주세요.')
      const r = await api.memberUnlock(props.member.id, pin.value)
      if (r.mustChange) {
        current.value = pin.value
        forceReset.value = true
        return
      }
    } else {
      if (mode.value === 'reset' && !current.value) return void (error.value = '입장번호를 입력해 주세요.')
      if (!valid(next.value)) return void (error.value = '새 번호는 숫자 4~12자리로 정해 주세요.')
      if (next.value !== confirm.value) return void (error.value = '새 번호 두 개가 서로 다릅니다.')
      await api.memberSetPin(props.member.id, next.value, mode.value === 'reset' ? current.value : undefined)
    }
    await data.loadMembers()
    emit('unlocked')
  } catch (e) {
    if (e instanceof ApiError && (e.body.alreadySet || e.body.needSetup || e.body.mustChange)) await data.loadMembers()
    error.value = e instanceof ApiError ? e.message : '처리하지 못했습니다.'
  } finally {
    busy.value = false
    pin.value = ''
  }
}
</script>

<template>
  <div class="gate card">
    <div class="who">
      <span class="avatar" :style="{ background: member.color }">{{ member.name.slice(0, 1) }}</span>
      <div>
        <h2>{{ member.name }} 가계부</h2>
        <div class="muted small">
          <template v-if="mode === 'setup'">처음이에요. 본인만 아는 번호를 정해 주세요.</template>
          <template v-else-if="mode === 'reset'">번호가 초기화됐어요. 입장번호를 넣고 새 번호를 정해 주세요.</template>
          <template v-else>본인 번호를 입력하면 이 기기에서 7일간 열려 있어요.</template>
        </div>
      </div>
    </div>
    <form class="grid" @submit.prevent="submit">
      <template v-if="mode === 'unlock'">
        <label class="small muted" for="mp-pin">개인 번호</label>
        <Password v-model="pin" input-id="mp-pin" :feedback="false" toggle-mask fluid :input-props="{ inputmode: 'numeric', autocomplete: 'off' }" />
      </template>
      <template v-else>
        <template v-if="mode === 'reset'">
          <label class="small muted" for="mp-cur">입장번호</label>
          <Password v-model="current" input-id="mp-cur" :feedback="false" toggle-mask fluid :input-props="{ inputmode: 'numeric', autocomplete: 'off' }" />
        </template>
        <label class="small muted" for="mp-next">새 번호 (숫자 4~12자리)</label>
        <Password v-model="next" input-id="mp-next" :feedback="false" toggle-mask fluid :input-props="{ inputmode: 'numeric', autocomplete: 'off' }" />
        <label class="small muted" for="mp-conf">새 번호 확인</label>
        <Password v-model="confirm" input-id="mp-conf" :feedback="false" toggle-mask fluid :input-props="{ inputmode: 'numeric', autocomplete: 'off' }" />
      </template>
      <Message v-if="error" severity="error" size="small" :closable="false">{{ error }}</Message>
      <Button type="submit" :label="mode === 'unlock' ? '열기' : '번호 정하고 열기'" :loading="busy" fluid />
      <div v-if="mode === 'unlock'" class="muted small">번호를 잊었다면 관리 모드 › 구성원 관리에서 초기화할 수 있어요.</div>
    </form>
  </div>
</template>

<style scoped>
.gate { max-width: 380px; margin: 24px auto; display: grid; gap: 16px; padding: 24px; }
.who { display: flex; gap: 12px; align-items: center; }
.avatar { width: 40px; height: 40px; border-radius: 50%; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 700; }
</style>
