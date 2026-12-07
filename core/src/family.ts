import type { Member, MemberRow, SettlementItem, SettlementSection, Transaction } from './types'
import { periodRange, previousSameElapsed, type PeriodKind, type Range } from './aggregate'
import { daysInMonth } from './dateUtil'

// ─────────────────────────────────────────────────────────────────────────────
// 구성원
// ─────────────────────────────────────────────────────────────────────────────

export const DEFAULT_MEMBERS: MemberRow[] = [
  { id: 'm1', name: '폴턍', role: '아빠', color: '#2a78d6', sort: 1, active: true, pin_hash: null, pin_set_at: null, must_change: false },
  { id: 'm2', name: '찡코', role: '엄마', color: '#e87ba4', sort: 2, active: true, pin_hash: null, pin_set_at: null, must_change: false },
  { id: 'm3', name: '럭키', role: '딸', color: '#eda100', sort: 3, active: true, pin_hash: null, pin_set_at: null, must_change: false },
  { id: 'm4', name: '빠월', role: '아들', color: '#1baf7a', sort: 4, active: true, pin_hash: null, pin_set_at: null, must_change: false },
]

/** 서버 밖으로 내보낼 때 번호 해시 제거 */
export function publicMember(m: MemberRow): Member {
  return { id: m.id, name: m.name, role: m.role, color: m.color, sort: m.sort, active: m.active, has_pin: !!m.pin_hash, must_change: m.must_change }
}

/** 개인 번호 규칙: 숫자 4~12자리 */
export const isValidPin = (v: unknown): v is string => typeof v === 'string' && /^[0-9]{4,12}$/.test(v)

// ─────────────────────────────────────────────────────────────────────────────
// 개인 가계부 분석 · 칭찬 / 야유
// ─────────────────────────────────────────────────────────────────────────────

/** 가계부 분석 입력 (직접 입력 + 본인 지정 카드 거래) */
export interface SpendItem {
  date: string
  amount: number
  category_id: string
}

export const PRAISE = { minRatio: 0.1, minAmount: 10_000 } // 10% 이상 그리고 1만원 이상 감소
export const BOO = { minRatio: 0.1 } // 10% 이상 증가

export interface CategoryDelta {
  category_id: string
  current: number
  previous: number
  diff: number // current - previous (음수 = 절약)
  ratio: number | null // diff / previous
}

export interface PeriodReport {
  kind: PeriodKind
  range: Range
  prevRange: Range
  total: number
  prevTotal: number
  totalRatio: number | null
  count: number
  categories: CategoryDelta[] // 이번 기간 금액 순
  praise: CategoryDelta[] // 아낀 분류 (절약액 큰 순)
  boo: CategoryDelta[] // 늘어난 분류 (증가율 큰 순)
  totalPraise: boolean
  totalBoo: boolean
}

const inR = (d: string, r: Range) => d >= r.from && d <= r.to
const sum = (xs: SpendItem[]) => xs.reduce((s, x) => s + x.amount, 0)

export function isPraise(current: number, previous: number): boolean {
  if (previous <= 0) return false
  const saved = previous - current
  return saved >= PRAISE.minAmount && saved / previous >= PRAISE.minRatio
}

export function isBoo(current: number, previous: number): boolean {
  if (previous <= 0) return false
  return (current - previous) / previous >= BOO.minRatio
}

/** 이번 주/달(기준일까지)과 지난 주/달 같은 경과일 비교 */
export function periodReport(items: SpendItem[], kind: PeriodKind, ref: string): PeriodReport {
  const full = periodRange(kind, ref)
  const range = { from: full.from, to: ref < full.to ? ref : full.to }
  const prevRange = previousSameElapsed(kind, ref)
  const cur = items.filter((x) => inR(x.date, range))
  const prev = items.filter((x) => inR(x.date, prevRange))
  const ids = new Set([...cur, ...prev].map((x) => x.category_id))
  const categories: CategoryDelta[] = [...ids]
    .map((id) => {
      const c = sum(cur.filter((x) => x.category_id === id))
      const p = sum(prev.filter((x) => x.category_id === id))
      return { category_id: id, current: c, previous: p, diff: c - p, ratio: p ? (c - p) / p : null }
    })
    .sort((a, b) => b.current - a.current || b.previous - a.previous)
  const total = sum(cur)
  const prevTotal = sum(prev)
  return {
    kind,
    range,
    prevRange,
    total,
    prevTotal,
    totalRatio: prevTotal ? (total - prevTotal) / prevTotal : null,
    count: cur.length,
    categories,
    praise: categories.filter((c) => isPraise(c.current, c.previous)).sort((a, b) => a.diff - b.diff),
    boo: categories.filter((c) => isBoo(c.current, c.previous)).sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0)),
    totalPraise: isPraise(total, prevTotal),
    totalBoo: isBoo(total, prevTotal),
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 온가족 월 정산
// ─────────────────────────────────────────────────────────────────────────────

export const SECTION_ORDER: SettlementSection[] = ['income', 'loan', 'saving', 'common', 'member', 'other', 'balance']
export const SECTION_LABEL: Record<Exclude<SettlementSection, 'member' | 'other'>, string> = {
  income: '수입',
  loan: '대출',
  saving: '저축',
  common: '공동',
  balance: '잔액',
}
/** 지출로 합산하는 섹션 */
export const EXPENSE_SECTIONS: SettlementSection[] = ['loan', 'saving', 'common', 'member', 'other']

/** 정산 텍스트의 섹션 이름 → 종류 (구성원 이름은 member) */
export function sectionOf(label: string, members: Pick<Member, 'id' | 'name'>[]): { section: SettlementSection; member_id: string | null } {
  const l = label.trim()
  for (const [k, v] of Object.entries(SECTION_LABEL)) if (l === v) return { section: k as SettlementSection, member_id: null }
  const m = members.find((x) => x.name === l)
  if (m) return { section: 'member', member_id: m.id }
  return { section: 'other', member_id: null }
}

/**
 * 정산 텍스트의 금액 규칙 (11월 정산 원문으로 검증):
 *  - 쉼표가 있으면 원 단위 그대로        예) 412,300 → 412,300원
 *  - 쉼표 없이 10000 미만이면 만원 단위  예) 300 → 3,000,000원, 1 → 10,000원
 *  - 쉼표 없이 10000 이상이면 원 단위    예) 18040 → 18,040원 (경고 표시)
 */
export function parseAmountToken(token: string): { amount: number; unit: 'won' | 'manwon' | 'ambiguous' } {
  const t = token.trim()
  const n = Number(t.replace(/,/g, ''))
  if (t.includes(',')) return { amount: n, unit: 'won' }
  if (n < 10_000) return { amount: n * 10_000, unit: 'manwon' }
  return { amount: n, unit: 'ambiguous' }
}

export interface ParsedSection {
  label: string
  section: SettlementSection
  member_id: string | null
  headerTotal: number | null
  items: { name: string; amount: number; balance: number | null; note: string }[]
}

export interface SettlementCheck {
  label: string
  headerTotal: number | null
  itemSum: number
  ok: boolean | null // null = 헤더 합계 없음(잔액 등)
}

export interface ParsedSettlement {
  month: string | null
  sections: ParsedSection[]
  checks: SettlementCheck[]
  warnings: string[]
}

/** "<11월 정산>" → YYYY-MM (연도 생략 시: 기준일보다 미래 달이면 작년) */
export function inferMonth(title: string, today: string): string | null {
  const m = title.match(/(?:(\d{4})\s*년\s*)?(\d{1,2})\s*월/)
  if (!m) return null
  const mon = Number(m[2])
  if (mon < 1 || mon > 12) return null
  const [ty, tm] = today.split('-').map(Number)
  const year = m[1] ? Number(m[1]) : mon > tm ? ty - 1 : ty
  return `${year}-${String(mon).padStart(2, '0')}`
}

const HEADER_RE = /^\s*\*\s*(.+?)\s*([\d,]+)?\s*$/
const ITEM_RE = /^\s*(.+?)\s+([\d,]+)\s*(?:\((.*)\))?\s*$/

/** 카톡으로 받은 정산 텍스트 → 구조화 (저장하지 않음, 미리보기용) */
export function parseSettlementText(text: string, members: Pick<Member, 'id' | 'name'>[], today: string): ParsedSettlement {
  const lines = text.split(/\r?\n/)
  const sections: ParsedSection[] = []
  const warnings: string[] = []
  let month: string | null = null
  let cur: ParsedSection | null = null

  lines.forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    if (/^<.*>$/.test(line) || /정산/.test(line) && !line.startsWith('*') && !ITEM_RE.test(line)) {
      month = month ?? inferMonth(line, today)
      return
    }
    const h = line.match(HEADER_RE)
    if (line.startsWith('*') && h) {
      const label = h[1].replace(/\s+[\d,]+$/, '').trim()
      const info = sectionOf(label, members)
      cur = { label, ...info, headerTotal: h[2] ? Number(h[2].replace(/,/g, '')) : null, items: [] }
      sections.push(cur)
      return
    }
    const it = line.match(ITEM_RE)
    if (it && cur) {
      const { amount, unit } = parseAmountToken(it[2])
      if (unit === 'ambiguous') warnings.push(`${i + 1}행 '${line}': 쉼표 없는 큰 숫자라 원 단위로 읽었습니다.`)
      const noteRaw = (it[3] ?? '').trim()
      let balance: number | null = null
      let note = noteRaw
      const b = noteRaw.match(/잔액\s*([\d,]+)/)
      if (b) {
        balance = parseAmountToken(b[1]).amount
        note = noteRaw.replace(b[0], '').replace(/^[\s,]+|[\s,]+$/g, '')
      }
      cur.items.push({ name: it[1].trim(), amount, balance, note })
      return
    }
    warnings.push(`${i + 1}행 '${line}': 읽지 못해 건너뛰었습니다.`)
  })

  // 항목 없이 합계만 있는 섹션(예: *폴턍 1,235,451) → '합계' 항목 1개
  for (const s of sections) if (s.items.length === 0 && s.headerTotal !== null) s.items.push({ name: '합계', amount: s.headerTotal, balance: null, note: '' })

  const checks = sections.map((s) => {
    const itemSum = s.items.reduce((a, x) => a + x.amount, 0)
    return { label: s.label, headerTotal: s.headerTotal, itemSum, ok: s.headerTotal === null ? null : s.headerTotal === itemSum }
  })
  if (!month) warnings.push('정산 월을 찾지 못했습니다. 저장할 월을 직접 선택하세요.')
  return { month, sections, checks, warnings }
}

/** 파싱 결과 → 저장용 항목 */
export function sectionsToItems(sections: ParsedSection[], newId: () => string): SettlementItem[] {
  const items: SettlementItem[] = []
  let sort = 0
  for (const s of sections)
    for (const it of s.items)
      items.push({ id: newId(), section: s.section, section_label: s.label, member_id: s.member_id, name: it.name, amount: it.amount, balance: it.balance, note: it.note, sort: sort++, source: 'text' })
  return items
}

export interface SettlementTotals {
  income: number
  expense: number
  net: number
  bySection: Record<SettlementSection, number>
  byLabel: { label: string; section: SettlementSection; total: number }[]
  loanBalance: number
  assets: number // 잔액 섹션 합계
}

export function settlementTotals(items: SettlementItem[]): SettlementTotals {
  const bySection = Object.fromEntries(SECTION_ORDER.map((k) => [k, 0])) as Record<SettlementSection, number>
  const labels = new Map<string, { label: string; section: SettlementSection; total: number }>()
  for (const it of items) {
    bySection[it.section] += it.amount
    const k = `${it.section}|${it.section_label}`
    const e = labels.get(k) ?? { label: it.section_label, section: it.section, total: 0 }
    e.total += it.amount
    labels.set(k, e)
  }
  const income = bySection.income
  const expense = EXPENSE_SECTIONS.reduce((s, k) => s + bySection[k], 0)
  return {
    income,
    expense,
    net: income - expense,
    bySection,
    byLabel: [...labels.values()],
    loanBalance: items.filter((i) => i.section === 'loan').reduce((s, i) => s + (i.balance ?? 0), 0),
    assets: bySection.balance,
  }
}

/** 금액 → 정산 텍스트 표기 (만원 단위로 떨어지고 1억 미만이면 만원 단위로) */
export function formatSettlementAmount(amount: number): string {
  if (amount > 0 && amount % 10_000 === 0 && amount < 100_000_000) return String(amount / 10_000)
  return amount.toLocaleString('en-US')
}

/** 저장된 정산 → 카톡용 텍스트 (보내준 형식과 동일) */
export function settlementToText(month: string, items: SettlementItem[]): string {
  const out = [`<${Number(month.slice(5, 7))}월 정산>`]
  const groups = new Map<string, SettlementItem[]>()
  for (const it of [...items].sort((a, b) => a.sort - b.sort)) {
    const k = `${it.section}|${it.section_label}`
    groups.set(k, [...(groups.get(k) ?? []), it])
  }
  for (const list of groups.values()) {
    const label = list[0].section_label
    const total = list.reduce((s, x) => s + x.amount, 0)
    out.push('', `*${label}${list[0].section === 'balance' ? ' ' : ` ${total.toLocaleString('en-US')}`}`)
    const onlyTotal = list.length === 1 && list[0].name === '합계'
    if (onlyTotal) continue
    for (const it of list) {
      const extra = [it.balance !== null ? `잔액 ${formatSettlementAmount(it.balance)}` : '', it.note].filter(Boolean).join(', ')
      out.push(`${it.name} ${formatSettlementAmount(it.amount)}${extra ? `(${extra})` : ''}`)
    }
  }
  return out.join('\n')
}

/** 업종 → 정산 공동 항목 이름 (보내주신 정산 항목 이름 기준, 설정에서 변경 가능) */
export const DEFAULT_COMMON_MAPPING: Record<string, string> = {
  mart: '장보기',
  online: '장보기',
  delivery: '외식',
  food: '외식',
  convenience: '간식',
  dept: '의류',
  living: '생필품',
  medical: '의료',
  transport: '교통비',
  subscription: '구독료',
  utility: '관리비',
  education: '교육',
  kids: '육아',
  culture: '문화',
  travel: '여행',
  etc: '기타',
  uncategorized: '기타',
}

export function monthRange(month: string): Range {
  const from = `${month}-01`
  return { from, to: `${month}-${String(daysInMonth(from)).padStart(2, '0')}` }
}

/** 그 달 카드 거래(사람 지정 안 된 공동 거래) → 공동 항목별 합계 제안 */
export function suggestCommon(txs: Transaction[], month: string, mapping: Record<string, string>): { name: string; amount: number }[] {
  const r = monthRange(month)
  const m = new Map<string, number>()
  for (const t of txs) {
    if (t.status !== 'approved' || t.member_id || !inR(t.approved_date, r)) continue
    const name = mapping[t.category_id] ?? '기타'
    m.set(name, (m.get(name) ?? 0) + t.amount)
  }
  return [...m.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount)
}


// ─────────────────────────────────────────────────────────────────────────────
// 분석 (개인 가계부 · 월 정산)
// ─────────────────────────────────────────────────────────────────────────────

/** 분석용 지출 항목 (label: 메모 또는 카드 가맹점) */
export interface LabeledSpend extends SpendItem {
  label: string
}

export interface SpendSummary {
  range: Range
  total: number
  count: number
  avg: number
  dailyAvg: number
  forecast: number | null // 진행 중인 기간의 기간 말 예상
  prevTotal: number
  changeRatio: number | null
}

/**
 * 기간 요약. 기준일이 오늘보다 앞선 기간(지난 기간)이면 기간 전체,
 * 진행 중인 기간이면 오늘까지로 계산하고 직전 기간 같은 경과일과 비교.
 */
export function spendSummary(items: SpendItem[], kind: PeriodKind, ref: string, today: string): SpendSummary {
  const full = periodRange(kind, ref)
  const inProgress = today >= full.from && today < full.to
  const end = inProgress ? today : full.to
  const cur = items.filter((x) => inR(x.date, { from: full.from, to: end }))
  const prev = items.filter((x) => inR(x.date, previousSameElapsed(kind, end)))
  const total = sum(cur)
  const prevTotal = sum(prev)
  const days = Math.round((Date.parse(end) - Date.parse(full.from)) / 86_400_000) + 1
  const length = Math.round((Date.parse(full.to) - Date.parse(full.from)) / 86_400_000) + 1
  return {
    range: full,
    total,
    count: cur.length,
    avg: cur.length ? Math.round(total / cur.length) : 0,
    dailyAvg: days > 0 ? Math.round(total / days) : 0,
    forecast: inProgress && days > 0 ? Math.round((total / days) * length) : null,
    prevTotal,
    changeRatio: prevTotal ? (total - prevTotal) / prevTotal : null,
  }
}

export const spendInRange = <T extends SpendItem>(items: T[], r: Range) => items.filter((x) => inR(x.date, r))

export function spendByCategory(items: SpendItem[]): { category_id: string; total: number; count: number; ratio: number }[] {
  const m = new Map<string, { total: number; count: number }>()
  for (const x of items) {
    const e = m.get(x.category_id) ?? { total: 0, count: 0 }
    e.total += x.amount
    e.count++
    m.set(x.category_id, e)
  }
  const total = sum(items)
  return [...m.entries()].map(([category_id, v]) => ({ category_id, ...v, ratio: total ? v.total / total : 0 })).sort((a, b) => b.total - a.total)
}

export function spendByDay(items: SpendItem[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const x of items) out[x.date] = (out[x.date] ?? 0) + x.amount
  return out
}

export function spendByMonth(items: SpendItem[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const x of items) out[x.date.slice(0, 7)] = (out[x.date.slice(0, 7)] ?? 0) + x.amount
  return out
}

/** 월=0 … 일=6 */
export function spendByDow(items: SpendItem[]): number[] {
  const out = Array(7).fill(0)
  for (const x of items) out[(new Date(`${x.date}T00:00:00Z`).getUTCDay() + 6) % 7] += x.amount
  return out
}

/** 많이 쓴 곳 (같은 이름끼리 합산) */
export function topLabels(items: LabeledSpend[], n = 10): { label: string; total: number; count: number; category_id: string }[] {
  const m = new Map<string, { label: string; total: number; count: number; category_id: string }>()
  for (const x of items) {
    const key = x.label.trim() || '(메모 없음)'
    const e = m.get(key) ?? { label: key, total: 0, count: 0, category_id: x.category_id }
    e.total += x.amount
    e.count++
    m.set(key, e)
  }
  return [...m.values()].sort((a, b) => b.total - a.total || b.count - a.count).slice(0, n)
}

// ── 월 정산 분석 ──

export interface MonthTotals extends SettlementTotals {
  month: string
  savingRate: number | null // 저축 ÷ 수입
}

/** 정산 목록 → 월별 합계 (오래된 달부터) */
export function settlementTrend(list: { month: string; items: SettlementItem[] }[]): MonthTotals[] {
  return [...list]
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((s) => {
      const t = settlementTotals(s.items)
      return { ...t, month: s.month, savingRate: t.income ? t.bySection.saving / t.income : null }
    })
}

/** 칭찬·야유 판정 대상 (지출성 섹션. 대출 상환·저축은 늘어도 나쁜 게 아니라 제외) */
export const JUDGED_SECTIONS: SettlementSection[] = ['common', 'member', 'other']

export interface ItemChange {
  section: SettlementSection
  section_label: string
  name: string
  current: number
  previous: number | null // 지난달에 없던 항목이면 null
  diff: number
  ratio: number | null
  verdict: 'praise' | 'boo' | null
}

/** 이번 달 vs 지난달 항목별 증감 (섹션 이름 + 항목 이름 기준) */
export function settlementItemChanges(cur: SettlementItem[], prev: SettlementItem[] | null): ItemChange[] {
  const key = (i: SettlementItem) => `${i.section}|${i.section_label}|${i.name}`
  const prevMap = new Map<string, number>()
  for (const i of prev ?? []) prevMap.set(key(i), (prevMap.get(key(i)) ?? 0) + i.amount)
  const curMap = new Map<string, { item: SettlementItem; amount: number }>()
  for (const i of cur) {
    const e = curMap.get(key(i)) ?? { item: i, amount: 0 }
    e.amount += i.amount
    curMap.set(key(i), e)
  }
  // 지난달에만 있던 항목도 포함 (이번 달 0원)
  for (const i of prev ?? []) if (!curMap.has(key(i))) curMap.set(key(i), { item: { ...i, amount: 0 }, amount: 0 })
  return [...curMap.entries()]
    .filter(([, v]) => v.item.section !== 'balance')
    .map(([k, { item, amount }]) => {
      const p = prevMap.has(k) ? prevMap.get(k)! : null
      const judged = JUDGED_SECTIONS.includes(item.section) && p !== null
      return {
        section: item.section,
        section_label: item.section_label,
        name: item.name,
        current: amount,
        previous: p,
        diff: amount - (p ?? 0),
        ratio: p ? (amount - p) / p : null,
        verdict: judged ? (isPraise(amount, p!) ? 'praise' : isBoo(amount, p!) ? 'boo' : null) : null,
      } as ItemChange
    })
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
}

/** 공동 항목 중 기간 합계 상위 n개의 월별 금액 */
export function commonItemTrend(list: { month: string; items: SettlementItem[] }[], n = 6): { months: string[]; series: { name: string; values: number[] }[] } {
  const months = list.map((s) => s.month).sort()
  const totals = new Map<string, number>()
  for (const s of list) for (const i of s.items) if (i.section === 'common') totals.set(i.name, (totals.get(i.name) ?? 0) + i.amount)
  const names = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k)
  return {
    months,
    series: names.map((name) => ({
      name,
      values: months.map((m) => list.find((s) => s.month === m)!.items.filter((i) => i.section === 'common' && i.name === name).reduce((a, i) => a + i.amount, 0)),
    })),
  }
}

/** 올해(또는 지정 연도) 누적 */
export function yearSummary(trend: MonthTotals[], year: string) {
  const ys = trend.filter((t) => t.month.startsWith(year))
  const add = (f: (t: MonthTotals) => number) => ys.reduce((s, t) => s + f(t), 0)
  const income = add((t) => t.income)
  const saving = add((t) => t.bySection.saving)
  return { months: ys.length, income, expense: add((t) => t.expense), net: add((t) => t.net), saving, savingRate: income ? saving / income : null }
}

// ─────────────────────────────────────────────────────────────────────────────
// 정산 카드 배치 (드래그로 바꾸고 저장, 모든 달에 같은 배치 적용)
// ─────────────────────────────────────────────────────────────────────────────

export const LAYOUT_COLUMNS = 4

/** 섹션 카드의 고정 키 (구성원은 이름이 바뀌어도 유지되도록 id 기준) */
export function sectionKey(s: { section: SettlementSection; section_label: string; member_id: string | null }): string {
  return s.section === 'member' && s.member_id ? `member:${s.member_id}` : `${s.section}:${s.section_label}`
}

/** 저장된 배치가 없을 때 기본 열 (수입·잔액 | 대출·저축·기타 | 공동 | 구성원) */
function defaultColumnOf(key: string): number {
  if (key.startsWith('income:') || key.startsWith('balance:')) return 0
  if (key.startsWith('loan:') || key.startsWith('saving:') || key.startsWith('other:')) return 1
  if (key.startsWith('common:')) return 2
  return 3
}

/**
 * 이번 달 섹션들을 열에 배치.
 *  - 저장된 배치의 순서를 따르고, 이번 달에 없는 섹션은 건너뜀
 *  - 처음 보는 섹션은 (저장된 배치가 있으면) 가장 짧은 열 끝, (없으면) 기본 열에 배치
 *  - size: 카드 높이 추정치(항목 수 등)
 */
export function arrangeSections<T extends { key: string; size: number }>(groups: T[], saved: string[][] | null, cols = LAYOUT_COLUMNS): T[][] {
  const out: T[][] = Array.from({ length: cols }, () => [])
  const byKey = new Map(groups.map((g) => [g.key, g]))
  const placed = new Set<string>()
  if (saved?.length) {
    saved.forEach((col, i) => {
      const target = Math.min(i, cols - 1) // 열 수가 줄었으면 남는 열은 마지막 열로
      for (const k of col) {
        const g = byKey.get(k)
        if (g && !placed.has(k)) {
          out[target].push(g)
          placed.add(k)
        }
      }
    })
  }
  const height = (c: T[]) => c.reduce((s, g) => s + g.size + 2, 0)
  for (const g of groups) {
    if (placed.has(g.key)) continue
    let target: number
    if (saved?.length) target = out.reduce((best, c, i) => (height(c) < height(out[best]) ? i : best), 0)
    else target = Math.min(defaultColumnOf(g.key), cols - 1)
    out[target].push(g)
    placed.add(g.key)
  }
  return out
}

/** 좁은 화면: 열 순서대로 이어 붙인 뒤 n개 열 중 가장 짧은 열에 차례로 */
export function reflowColumns<T extends { size: number }>(columns: T[][], n: number): T[][] {
  const flat = columns.flat()
  const out: T[][] = Array.from({ length: n }, () => [])
  const h = (c: T[]) => c.reduce((s, g) => s + g.size + 2, 0)
  for (const g of flat) out[out.reduce((b, c, i) => (h(c) < h(out[b]) ? i : b), 0)].push(g)
  return out
}

/**
 * 드래그로 바꾼 이번 달 배치를 저장용으로 합침.
 * 이번 달에 없어서 화면에 안 보인 섹션은 원래 있던 열 끝에 그대로 남겨 다른 달 배치가 깨지지 않게 함.
 */
export function mergeLayout(visible: string[][], previous: string[][] | null): string[][] {
  const shown = new Set(visible.flat())
  const out = visible.map((c) => [...c])
  ;(previous ?? []).forEach((col, i) => {
    const t = Math.min(i, out.length - 1)
    for (const k of col) if (!shown.has(k) && !out.some((c) => c.includes(k))) out[t].push(k)
  })
  return out
}

export function isValidLayout(v: unknown): v is string[][] {
  return (
    Array.isArray(v) &&
    v.length >= 1 &&
    v.length <= 6 &&
    v.every((c) => Array.isArray(c) && c.length <= 60 && c.every((k) => typeof k === 'string' && k.length > 0 && k.length <= 80)) &&
    new Set(v.flat()).size === v.flat().length
  )
}
