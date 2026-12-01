<script setup lang="ts">
import { ref } from 'vue'
import PinForm from '@/components/PinForm.vue'
import { useSession } from '@/stores/session'

defineProps<{ title: string }>()
const session = useSession()
const busy = ref(false)
const error = ref<string | null>(null)

async function submit(pass: string) {
  busy.value = true
  error.value = null
  try {
    await session.adminLogin(pass)
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <slot v-if="session.admin" />
  <div v-else class="gate">
    <div class="card box">
      <h2><i class="pi pi-lock" /> {{ title }}</h2>
      <p class="muted small">이 메뉴는 실제 데이터를 바꾸거나 내려받는 관리 메뉴입니다. 관리 번호를 입력하면 30분 동안 사용할 수 있어요.</p>
      <PinForm label="관리 번호" submit-label="관리 모드 열기" :busy="busy" :error="error" @submit="submit" />
    </div>
  </div>
</template>

<style scoped>
.gate { display: flex; justify-content: center; padding: 40px 0; }
.box { width: 100%; max-width: 380px; display: grid; gap: 12px; padding: 24px; }
h2 { display: flex; gap: 8px; align-items: center; }
</style>
