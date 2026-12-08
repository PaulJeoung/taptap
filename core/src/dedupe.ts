import type { ImportChange, ParsedTx, Transaction } from './types'
import { matchKey } from './categorize'

type KeySource = Pick<
  ParsedTx,
  'card_last4' | 'approved_date' | 'approved_time' | 'approval_no' | 'merchant_norm' | 'amount'
>

/**
 * 거래 고유키.
 *  - 승인번호 있음: 카드끝4 | 승인일자 | 승인번호
 *  - 승인번호 없음: 카드끝4 | 일시 | 가맹점 | 금액
 *  - 음수(부분취소 등) 행은 원거래와 키가 겹치지 않도록 '|neg' 접미사
 */
export function makeTxKey(t: KeySource, prefix?: string): string {
  const core = t.approval_no
    ? `${t.card_last4}|${t.approved_date}|${t.approval_no}`
    : `${t.card_last4}|${t.approved_date}T${t.approved_time}|${matchKey(t.merchant_norm)}|${t.amount}`
  // 삼성카드는 기존 키 그대로(하위 호환), 다른 결제수단은 결제수단 id 를 앞에 붙여 카드사 간 충돌 방지
  const base = prefix ? `${prefix}|${core}` : core
  return t.amount < 0 ? `${base}|neg` : base
}

/** 같은 파일 안에서 키가 겹치는 행은 #2, #3… 을 붙여 서로 다른 거래로 유지 (파일 순서 기준, 재실행해도 동일) */
export function assignKeys(rows: Omit<ParsedTx, 'tx_key'>[], prefixOf?: (r: Omit<ParsedTx, 'tx_key'>) => string | undefined): ParsedTx[] {
  const seen = new Map<string, number>()
  return rows.map((r) => {
    const base = makeTxKey(r, prefixOf?.(r))
    const n = (seen.get(base) ?? 0) + 1
    seen.set(base, n)
    return { ...r, tx_key: n === 1 ? base : `${base}#${n}` }
  })
}

/** 재다운로드 시 바뀔 수 있는 필드 (결제일 확정, 취소, 금액 정정 등) */
export const MUTABLE_FIELDS = [
  'amount',
  'settle_date',
  'status',
  'cancel_raw',
  'installment_type',
  'installment_months',
  'points_used',
  'approved_time',
  'approved_at',
  'merchant_raw',
  'merchant_norm',
  'member_type',
] as const satisfies readonly (keyof ParsedTx)[]

export interface MergeContext {
  importId: string
  now: string
  newId: () => string
  categorize: (merchantRaw: string) => string
  /** 새 거래에 결제수단·결제방식·출처 등을 덧붙임 (양식 CSV 의 분류·사용자·메모 포함) */
  decorate?: (inc: ParsedTx) => Partial<Transaction>
}

export interface MergeResult {
  transactions: Transaction[]
  added: number
  updated: number
  unchanged: number
  changes: ImportChange[]
}

export function mergeTransactions(existing: Transaction[], incoming: ParsedTx[], ctx: MergeContext): MergeResult {
  const byKey = new Map(existing.map((t, i) => [t.tx_key, i]))
  const list = existing.slice()
  const res: MergeResult = { transactions: list, added: 0, updated: 0, unchanged: 0, changes: [] }

  for (const inc of incoming) {
    const idx = byKey.get(inc.tx_key)
    if (idx === undefined) {
      const { extra: _extra, ...base } = inc
      const tx: Transaction = {
        ...base,
        id: ctx.newId(),
        category_id: ctx.categorize(inc.merchant_raw),
        category_source: 'rule',
        memo: '',
        tags: [],
        source_import_id: ctx.importId,
        created_at: ctx.now,
        updated_at: ctx.now,
        member_id: null,
        source_id: null,
        method: 'card',
        origin: 'import',
        ledger_entry_id: null,
        ...(ctx.decorate?.(inc) ?? {}),
      }
      byKey.set(inc.tx_key, list.length)
      list.push(tx)
      res.added++
      continue
    }

    const cur = list[idx]
    const fields: ImportChange['fields'] = {}
    for (const f of MUTABLE_FIELDS) {
      if (cur[f] !== inc[f]) fields[f] = { before: cur[f], after: inc[f] }
    }
    if (Object.keys(fields).length === 0) {
      res.unchanged++
      continue
    }
    const next: Transaction = { ...cur, updated_at: ctx.now }
    for (const f of MUTABLE_FIELDS) (next as unknown as Record<string, unknown>)[f] = inc[f]
    // 가맹점명이 바뀌었고 자동분류였다면 재분류 (수동 지정은 유지)
    if (fields.merchant_raw && cur.category_source === 'rule') next.category_id = ctx.categorize(inc.merchant_raw)
    list[idx] = next
    res.updated++
    res.changes.push({ tx_key: inc.tx_key, fields })
  }

  list.sort((a, b) => (a.approved_at < b.approved_at ? 1 : a.approved_at > b.approved_at ? -1 : 0))
  return res
}
