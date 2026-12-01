import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Category, ImportReport, MerchantRule, Transaction } from '@core/types'
import { isActive } from '@core/aggregate'
import { todayLocal } from '@core/dateUtil'
import { api, type ImportResult, type TxPatch } from '@/api'

export const useData = defineStore('data', () => {
  const transactions = ref<Transaction[]>([])
  const categories = ref<Category[]>([])
  const rules = ref<MerchantRule[]>([])
  const imports = ref<ImportReport[]>([])
  const loaded = ref(false)
  const loading = ref(false)
  const error = ref<string | null>(null)
  const today = ref(todayLocal())

  const active = computed(() => transactions.value.filter(isActive))
  const sortedCategories = computed(() => categories.value.slice().sort((a, b) => a.sort - b.sort))
  const catMap = computed(() => new Map(categories.value.map((c) => [c.id, c])))
  const cat = (id: string): Category =>
    catMap.value.get(id) ?? { id, name: id, color: '#a8a59a', icon: 'pi pi-tag', budget: 0, sort: 99 }

  async function load() {
    loading.value = true
    error.value = null
    try {
      const s = await api.state()
      transactions.value = s.transactions
      categories.value = s.categories
      rules.value = s.rules
      imports.value = s.imports
      loaded.value = true
      today.value = todayLocal()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  /** 로그아웃 시 화면에 남은 카드 내역 제거 */
  function reset() {
    transactions.value = []
    categories.value = []
    rules.value = []
    imports.value = []
    loaded.value = false
    error.value = null
  }

  /**
   * 파일을 한 개씩 순서대로 업로드 (요청 1건이 서버 시간 제한 안에 끝나도록).
   * 한 파일이 실패해도 나머지는 계속 진행.
   */
  async function importFiles(files: File[], onProgress?: (done: number, total: number, name: string) => void) {
    const results: ImportResult[] = []
    for (let i = 0; i < files.length; i++) {
      onProgress?.(i, files.length, files[i].name)
      try {
        results.push(...(await api.importFiles([files[i]])))
      } catch (e) {
        results.push({ file_name: files[i].name, error: (e as Error).message })
      }
    }
    onProgress?.(files.length, files.length, '')
    await load()
    return results
  }

  async function updateTx(id: string, patch: TxPatch) {
    await api.patchTx(id, patch)
    await load()
  }

  async function saveCategories(c: Category[]) {
    categories.value = await api.saveCategories(c)
  }

  async function saveRules(r: MerchantRule[]) {
    const res = await api.saveRules(r)
    await load()
    return res.recategorized
  }

  return {
    transactions, categories, rules, imports, loaded, loading, error, today,
    active, sortedCategories, cat, load, reset, importFiles, updateTx, saveCategories, saveRules,
  }
})
