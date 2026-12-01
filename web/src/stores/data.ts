import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { Category, ImportReport, MerchantRule, Transaction } from '@core/types'
import { isActive } from '@core/aggregate'
import { todayLocal } from '@core/dateUtil'
import { api, type TxPatch } from '@/api'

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

  async function importFiles(files: File[]) {
    const results = await api.importFiles(files)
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
