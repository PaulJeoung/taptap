import type { Category, Transaction } from './types'
import { addDays, addMonths, daysInMonth, diffDays, dowMon, monthKey } from './dateUtil'

export type PeriodKind = 'week' | 'month' | 'quarter' | 'year'

export interface Range {
  from: string // 포함
  to: string // 포함
}

export function periodRange(kind: PeriodKind, ref: string): Range {
  const [y, m] = ref.split('-').map(Number)
  switch (kind) {
    case 'week': {
      const from = addDays(ref, -dowMon(ref)) // 월요일 시작
      return { from, to: addDays(from, 6) }
    }
    case 'month': {
      const from = `${ref.slice(0, 7)}-01`
      return { from, to: `${ref.slice(0, 7)}-${String(daysInMonth(ref)).padStart(2, '0')}` }
    }
    case 'quarter': {
      const qStart = Math.floor((m - 1) / 3) * 3 + 1
      const from = `${y}-${String(qStart).padStart(2, '0')}-01`
      const last = addMonths(from, 2)
      return { from, to: `${last.slice(0, 7)}-${String(daysInMonth(last)).padStart(2, '0')}` }
    }
    case 'year':
      return { from: `${y}-01-01`, to: `${y}-12-31` }
  }
}

/** 직전 같은 기간 (전주/전월/전분기/전년) */
export function previousRange(kind: PeriodKind, ref: string): Range {
  const cur = periodRange(kind, ref)
  switch (kind) {
    case 'week':
      return periodRange('week', addDays(cur.from, -7))
    case 'month':
      return periodRange('month', addMonths(cur.from, -1))
    case 'quarter':
      return periodRange('quarter', addMonths(cur.from, -3))
    case 'year':
      return periodRange('year', addMonths(cur.from, -12))
  }
}

/**
 * 직전 기간의 "같은 경과일수" 구간 (예: 이번달 1~10일 vs 지난달 1~10일).
 * 진행 중인 기간을 공정하게 비교하기 위함.
 */
export function previousSameElapsed(kind: PeriodKind, ref: string): Range {
  const cur = periodRange(kind, ref)
  const prev = previousRange(kind, ref)
  const elapsed = diffDays(cur.from, ref)
  const to = addDays(prev.from, elapsed)
  return { from: prev.from, to: to > prev.to ? prev.to : to }
}

export const isActive = (t: Transaction) => t.status === 'approved'

export function inRange(t: Transaction, r: Range): boolean {
  return t.approved_date >= r.from && t.approved_date <= r.to
}

export function filterRange(txs: Transaction[], r: Range): Transaction[] {
  return txs.filter((t) => isActive(t) && inRange(t, r))
}

export const sumAmount = (txs: Transaction[]) => txs.reduce((s, t) => s + t.amount, 0)

export interface CategoryTotal {
  category_id: string
  total: number
  count: number
  ratio: number
}

export function byCategory(txs: Transaction[]): CategoryTotal[] {
  const m = new Map<string, { total: number; count: number }>()
  for (const t of txs) {
    const e = m.get(t.category_id) ?? { total: 0, count: 0 }
    e.total += t.amount
    e.count++
    m.set(t.category_id, e)
  }
  const total = sumAmount(txs)
  return [...m.entries()]
    .map(([category_id, v]) => ({ category_id, ...v, ratio: total ? v.total / total : 0 }))
    .sort((a, b) => b.total - a.total)
}

export function byDay(txs: Transaction[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of txs) out[t.approved_date] = (out[t.approved_date] ?? 0) + t.amount
  return out
}

/** 월~일 7칸 */
export function byDow(txs: Transaction[]): number[] {
  const out = Array(7).fill(0)
  for (const t of txs) out[dowMon(t.approved_date)] += t.amount
  return out
}

/** 0~23시 24칸 */
export function byHour(txs: Transaction[]): number[] {
  const out = Array(24).fill(0)
  for (const t of txs) out[Number(t.approved_time.slice(0, 2)) || 0] += t.amount
  return out
}

export function byMonth(txs: Transaction[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of txs.filter(isActive)) out[monthKey(t.approved_date)] = (out[monthKey(t.approved_date)] ?? 0) + t.amount
  return out
}

export interface MerchantStat {
  merchant: string
  total: number
  count: number
  category_id: string
}

export function merchantStats(txs: Transaction[]): MerchantStat[] {
  const m = new Map<string, MerchantStat>()
  for (const t of txs) {
    const e = m.get(t.merchant_norm) ?? { merchant: t.merchant_norm, total: 0, count: 0, category_id: t.category_id }
    e.total += t.amount
    e.count++
    m.set(t.merchant_norm, e)
  }
  return [...m.values()]
}

export function topMerchants(txs: Transaction[], n = 10, by: 'total' | 'count' = 'total'): MerchantStat[] {
  return merchantStats(txs)
    .sort((a, b) => b[by] - a[by] || b.total - a.total)
    .slice(0, n)
}

export interface Summary {
  range: Range
  total: number
  count: number
  avg: number
  prevTotal: number
  changeRatio: number | null
  dailyAvg: number
  forecast: number | null // 진행 중인 기간의 기간말 예상
}

export function summarize(all: Transaction[], kind: PeriodKind, ref: string): Summary {
  const range = periodRange(kind, ref)
  const txs = filterRange(all, range)
  const total = sumAmount(txs)
  const prevTotal = sumAmount(filterRange(all, previousSameElapsed(kind, ref)))
  const elapsed = Math.min(diffDays(range.from, ref), diffDays(range.from, range.to)) + 1
  const length = diffDays(range.from, range.to) + 1
  const inProgress = ref >= range.from && ref < range.to
  return {
    range,
    total,
    count: txs.length,
    avg: txs.length ? Math.round(total / txs.length) : 0,
    prevTotal,
    changeRatio: prevTotal ? (total - prevTotal) / prevTotal : null,
    dailyAvg: elapsed > 0 ? Math.round(total / elapsed) : 0,
    forecast: inProgress && elapsed > 0 ? Math.round((total / elapsed) * length) : null,
  }
}

export interface BudgetStatus {
  category_id: string
  budget: number
  spent: number
  ratio: number | null
  over: boolean
}

export function budgetStatus(categories: Category[], monthTxs: Transaction[]): BudgetStatus[] {
  const spent = new Map(byCategory(monthTxs).map((c) => [c.category_id, c.total]))
  return categories
    .map((c) => {
      const s = spent.get(c.id) ?? 0
      return {
        category_id: c.id,
        budget: c.budget,
        spent: s,
        ratio: c.budget > 0 ? s / c.budget : null,
        over: c.budget > 0 && s > c.budget,
      }
    })
    .filter((b) => b.budget > 0 || b.spent > 0)
}

/** 결제일(청구서) 단위 합계. 결제일 미확정 거래는 'pending' */
export function billingSummary(txs: Transaction[]): { settle_date: string; total: number; count: number }[] {
  const m = new Map<string, { total: number; count: number }>()
  for (const t of txs.filter(isActive)) {
    const k = t.settle_date ?? 'pending'
    const e = m.get(k) ?? { total: 0, count: 0 }
    e.total += t.amount
    e.count++
    m.set(k, e)
  }
  return [...m.entries()]
    .map(([settle_date, v]) => ({ settle_date, ...v }))
    .sort((a, b) => (a.settle_date === 'pending' ? -1 : b.settle_date === 'pending' ? 1 : b.settle_date.localeCompare(a.settle_date)))
}

export interface Recurring {
  merchant: string
  category_id: string
  months: number
  avgAmount: number
  typicalDay: number
  lastDate: string
  source: 'pattern' | 'category'
}

/**
 * 정기결제 감지
 *  - pattern: 같은 가맹점이 서로 다른 2개월 이상, 금액 편차 ±10% 이내, 결제일(일자) 편차 ±3일 이내
 *  - category: 구독 업종으로 분류된 가맹점 (1회만 있어도 표시)
 */
export function detectRecurring(all: Transaction[]): Recurring[] {
  const groups = new Map<string, Transaction[]>()
  for (const t of all.filter(isActive)) {
    const g = groups.get(t.merchant_norm) ?? []
    g.push(t)
    groups.set(t.merchant_norm, g)
  }
  const out: Recurring[] = []
  for (const [merchant, list] of groups) {
    const sorted = list.slice().sort((a, b) => a.approved_date.localeCompare(b.approved_date))
    const months = new Set(sorted.map((t) => monthKey(t.approved_date)))
    const amounts = sorted.map((t) => t.amount).sort((a, b) => a - b)
    const median = amounts[Math.floor(amounts.length / 2)]
    const days = sorted.map((t) => Number(t.approved_date.slice(8, 10)))
    const dayMed = days.slice().sort((a, b) => a - b)[Math.floor(days.length / 2)]
    const stableAmount = amounts.every((a) => Math.abs(a - median) <= median * 0.1)
    const stableDay = days.every((d) => Math.abs(d - dayMed) <= 3)
    const oncePerMonth = months.size === sorted.length
    const isPattern = months.size >= 2 && oncePerMonth && stableAmount && stableDay
    const isSub = sorted[0].category_id === 'subscription'
    if (!isPattern && !isSub) continue
    out.push({
      merchant,
      category_id: sorted[0].category_id,
      months: months.size,
      avgAmount: Math.round(amounts.reduce((s, a) => s + a, 0) / amounts.length),
      typicalDay: dayMed,
      lastDate: sorted[sorted.length - 1].approved_date,
      source: isPattern ? 'pattern' : 'category',
    })
  }
  return out.sort((a, b) => b.avgAmount - a.avgAmount)
}

export interface InstallmentStatus {
  id: string
  merchant: string
  amount: number
  months: number
  monthly: number
  paid: number
  remaining: number
  remainingAmount: number
}

/** 할부 잔여 (첫 청구 = 승인월의 다음 달 결제로 가정, 결제일 있으면 결제월 기준) */
export function installmentStatus(all: Transaction[], ref: string): InstallmentStatus[] {
  return all
    .filter((t) => isActive(t) && t.installment_months > 1)
    .map((t) => {
      const first = t.settle_date ?? addMonths(`${t.approved_date.slice(0, 7)}-01`, 1)
      // 첫 결제일부터 매월 같은 날 결제 → 기준일까지 지난 결제 횟수
      let paid = 0
      while (paid < t.installment_months && addMonths(first, paid) <= ref) paid++
      const monthly = Math.round(t.amount / t.installment_months)
      const remaining = t.installment_months - paid
      return {
        id: t.id,
        merchant: t.merchant_norm,
        amount: t.amount,
        months: t.installment_months,
        monthly,
        paid,
        remaining,
        remainingAmount: remaining === 0 ? 0 : t.amount - monthly * paid,
      }
    })
    .filter((i) => i.remaining > 0)
}
