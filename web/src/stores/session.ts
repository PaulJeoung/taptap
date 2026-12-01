import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { api, setAuthErrorHandler } from '@/api'

/** 입장(보기)·관리 권한 상태. 실제 권한 확인은 항상 서버가 함 */
export const useSession = defineStore('session', () => {
  const checked = ref(false)
  const viewer = ref(false)
  const admin = ref(false)
  const adminExp = ref<number | null>(null)
  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | null = null

  const adminLeftMin = computed(() => (adminExp.value ? Math.max(0, Math.ceil((adminExp.value * 1000 - now.value) / 60000)) : 0))

  async function refresh() {
    try {
      const s = await api.session()
      viewer.value = s.viewer
      admin.value = s.admin
      adminExp.value = s.adminExp
    } catch {
      viewer.value = false
      admin.value = false
    } finally {
      checked.value = true
    }
  }

  async function login(pass: string, token: string) {
    await api.login(pass, token)
    await refresh()
  }

  async function adminLogin(pass: string) {
    await api.adminLogin(pass)
    await refresh()
  }

  async function logout(scope: 'all' | 'admin') {
    await api.logout(scope).catch(() => undefined)
    await refresh()
  }

  setAuthErrorHandler(() => refresh())

  if (!timer) {
    timer = setInterval(() => {
      now.value = Date.now()
      if (admin.value && adminExp.value && adminExp.value * 1000 <= now.value) admin.value = false
    }, 15_000)
  }

  return { checked, viewer, admin, adminExp, adminLeftMin, refresh, login, adminLogin, logout }
})
