import { computed, ref, type Ref } from 'vue'
import type { Transaction } from '@core/types'
import { filterRange, periodRange, previousSameElapsed, summarize, sumAmount, type PeriodKind, type Range } from '@core/aggregate'
import { useData } from '@/stores/data'

export type ViewKind = Exclude<PeriodKind, 'year'> | 'billing'

export const VIEW_OPTIONS: { label: string; value: ViewKind }[] = [
  { label: '이번주', value: 'week' },
  { label: '이번달', value: 'month' },
  { label: '분기', value: 'quarter' },
  { label: '결제월', value: 'billing' },
]

export function usePeriod(kind: Ref<ViewKind>) {
  const data = useData()

  const settleDates = computed(() => {
    const s = new Set<string>()
    let pending = false
    for (const t of data.active) t.settle_date ? s.add(t.settle_date) : (pending = true)
    const list = [...s].sort().reverse()
    return { list, pending }
  })

  const billingOptions = computed(() => [
    ...(settleDates.value.pending ? [{ label: '결제일 미정 (최근 승인)', value: 'pending' }] : []),
    ...settleDates.value.list.map((d) => ({ label: `${d} 결제`, value: d })),
  ])

  const billingPick = ref<string | null>(null)
  const billingSel = computed(() => {
    if (billingPick.value && billingOptions.value.some((o) => o.value === billingPick.value)) return billingPick.value
    const upcoming = settleDates.value.list.filter((d) => d >= data.today).sort()[0]
    return upcoming ?? billingOptions.value[0]?.value ?? 'pending'
  })

  const billingTxs = (sel: string) => data.active.filter((t) => (sel === 'pending' ? !t.settle_date : t.settle_date === sel))

  const txs = computed<Transaction[]>(() => {
    if (kind.value === 'billing') return billingTxs(billingSel.value)
    return filterRange(data.transactions, periodRange(kind.value, data.today))
  })

  const range = computed<Range>(() => {
    if (kind.value !== 'billing') return periodRange(kind.value, data.today)
    const ds = txs.value.map((t) => t.approved_date).sort()
    return { from: ds[0] ?? data.today, to: ds[ds.length - 1] ?? data.today }
  })

  const prevTotal = computed(() => {
    if (kind.value !== 'billing') return sumAmount(filterRange(data.transactions, previousSameElapsed(kind.value, data.today)))
    const list = settleDates.value.list
    const i = billingSel.value === 'pending' ? -1 : list.indexOf(billingSel.value)
    const prev = list[i + 1]
    return prev ? sumAmount(billingTxs(prev)) : 0
  })

  const summary = computed(() => (kind.value === 'billing' ? null : summarize(data.transactions, kind.value, data.today)))

  const total = computed(() => sumAmount(txs.value))
  const changeRatio = computed(() => (prevTotal.value ? (total.value - prevTotal.value) / prevTotal.value : null))

  const label = computed(() => {
    if (kind.value === 'billing') return billingOptions.value.find((o) => o.value === billingSel.value)?.label ?? ''
    return `${range.value.from} ~ ${range.value.to}`
  })

  const prevLabel = computed(
    () => ({ week: '지난주 같은 기간', month: '지난달 같은 기간', quarter: '지난 분기 같은 기간', billing: '직전 결제' })[kind.value],
  )

  /** 결제 예정 = 오늘 이후 결제일 + 결제일 미정 거래 */
  const upcomingBill = computed(() => {
    const list = data.active.filter((t) => !t.settle_date || t.settle_date >= data.today)
    const next = settleDates.value.list.filter((d) => d >= data.today).sort()[0] ?? null
    return { total: sumAmount(list), next }
  })

  return {
    txs, range, total, prevTotal, changeRatio, summary, label, prevLabel,
    billingOptions, billingSel, billingPick, upcomingBill,
  }
}
