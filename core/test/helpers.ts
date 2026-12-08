import type { Sheet, Store, Transaction } from '../src/types'
import { DEFAULT_CATEGORIES, defaultRules } from '../src/categorize'

export const HEADER = ['카드번호', '본인가족구분', '승인일자', '승인시각', '가맹점명', '승인금액(원)', '일시불할부구분', '할부개월', '승인번호', '취소여부', '사용포인트', '결제일']

export type Row = [string, string, string, string, string, number, string, string, string, string, number, string]

export const row = (date: string, time: string, merchant: string, amount: number, approval: string, settle = '20261213', cancel = '-', months = '0'): Row => [
  '536648******3109', '본인', date, time, merchant, amount, months === '0' ? '일시불' : '할부', months, approval, cancel, 0, settle,
]

export function workbook(rows: Row[], opts: { summary?: { from: string; to: string; total: number; count: number }; txSheetName?: string } = {}): Sheet[] {
  const sheets: Sheet[] = []
  if (opts.summary) {
    const s = opts.summary
    sheets.push({
      name: '■ 카드이용내역',
      rows: [
        ['조회기간', '이용지역', '이용구분', '금액합계(원)', '건수합계(건)'],
        [`${s.from} ~ ${s.to}`, '국내', '일시불+할부', s.total, s.count],
      ],
    })
  }
  sheets.push({ name: opts.txSheetName ?? '■ 국내이용내역', rows: [HEADER, ...rows] })
  return sheets
}

export const emptyStore = (): Store => ({ transactions: [], categories: DEFAULT_CATEGORIES, rules: defaultRules(), imports: [] })

let seq = 0
export const meta = (over: Partial<{ importId: string; fileName: string; fileHash: string; now: string }> = {}) => ({
  importId: over.importId ?? `imp_${++seq}`,
  fileName: over.fileName ?? 'test.xlsx',
  fileHash: over.fileHash ?? `hash_${seq}`,
  now: over.now ?? '2026-12-01T00:00:00.000Z',
  newId: () => `tx_${++seq}`,
})

export function tx(p: Partial<Transaction> & Pick<Transaction, 'approved_date' | 'amount'>): Transaction {
  const merchant = p.merchant_raw ?? '테스트상점'
  return {
    id: p.id ?? `t_${++seq}`,
    tx_key: p.tx_key ?? `k_${seq}`,
    card_last4: '3109',
    member_type: '본인',
    approved_time: '12:00:00',
    approved_at: `${p.approved_date}T${p.approved_time ?? '12:00:00'}+09:00`,
    merchant_raw: merchant,
    merchant_norm: p.merchant_norm ?? merchant,
    installment_type: '일시불',
    installment_months: 0,
    approval_no: '00000000',
    status: 'approved',
    cancel_raw: '-',
    points_used: 0,
    settle_date: null,
    region: '국내',
    category_id: 'uncategorized',
    category_source: 'rule',
    memo: '',
    tags: [],
    source_import_id: 'imp',
    created_at: '',
    updated_at: '',
    member_id: null,
    source_id: null,
    method: 'card',
    origin: 'import',
    ledger_entry_id: null,
    ...p,
  }
}
