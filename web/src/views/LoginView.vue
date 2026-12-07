<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import PinForm from '@/components/PinForm.vue'
import { APP_NAME } from '@/brand'
import { useSession } from '@/stores/session'

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string
      reset: (id?: string) => void
      remove: (id: string) => void
    }
  }
}

const session = useSession()
const siteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined
const box = ref<HTMLElement | null>(null)
const token = ref('')
const busy = ref(false)
const error = ref<string | null>(null)
let widgetId: string | null = null

function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('봇 확인 스크립트를 불러오지 못했습니다.'))
    document.head.appendChild(s)
  })
}

onMounted(async () => {
  if (!siteKey) {
    error.value = '봇 확인 설정(VITE_TURNSTILE_SITE_KEY)이 없습니다.'
    return
  }
  try {
    await loadScript()
    widgetId = window.turnstile!.render(box.value!, {
      sitekey: siteKey,
      language: 'ko',
      callback: (t: string) => (token.value = t),
      'expired-callback': () => (token.value = ''),
      'error-callback': () => (token.value = ''),
    })
  } catch (e) {
    error.value = (e as Error).message
  }
})

onBeforeUnmount(() => {
  if (widgetId) window.turnstile?.remove(widgetId)
})

async function submit(pass: string) {
  if (!token.value) {
    error.value = '봇 확인이 끝날 때까지 잠시 기다려 주세요.'
    return
  }
  busy.value = true
  error.value = null
  try {
    await session.login(pass, token.value)
  } catch (e) {
    error.value = (e as Error).message
    token.value = ''
    if (widgetId) window.turnstile?.reset(widgetId) // 토큰은 1회용
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="wrap">
    <div class="card box">
      <div class="brand"><img src="/favicon.svg" alt="" width="40" height="40" /><h1>{{ APP_NAME }}</h1></div>
      <p class="muted small">우리 가족 카드·가계부입니다. 입장 번호를 입력해 주세요.</p>
      <PinForm label="입장 번호" submit-label="입장하기" :busy="busy" :error="error" @submit="submit">
        <div ref="box" class="ts" />
      </PinForm>
    </div>
  </div>
</template>

<style scoped>
.wrap { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 16px; }
.box { width: 100%; max-width: 360px; display: grid; gap: 12px; padding: 24px; }
.brand { display: flex; align-items: center; gap: 10px; }
.ts { min-height: 65px; display: flex; justify-content: center; }
</style>
