/** 엑셀 한 시트를 2차원 배열로 표현 (라이브러리 독립) */
export interface Sheet {
  name: string
  rows: unknown[][]
}

export type TxStatus = 'approved' | 'cancelled'
export type CategorySource = 'rule' | 'manual'

/** 엑셀 1행을 정규화한 결과 (저장 전) */
export interface ParsedTx {
  tx_key: string
  card_last4: string
  member_type: string
  approved_date: string // YYYY-MM-DD
  approved_time: string // HH:MM:SS
  approved_at: string // YYYY-MM-DDTHH:MM:SS+09:00
  merchant_raw: string
  merchant_norm: string
  amount: number // 원, 정수
  installment_type: string
  installment_months: number
  approval_no: string
  status: TxStatus
  cancel_raw: string
  points_used: number
  settle_date: string | null // YYYY-MM-DD
  region: string // 국내 / 해외
}

/** 저장되는 거래 레코드 (DB import 단위) */
export interface Transaction extends ParsedTx {
  id: string
  category_id: string
  category_source: CategorySource
  memo: string
  tags: string[]
  source_import_id: string
  created_at: string
  updated_at: string
}

export interface Category {
  id: string
  name: string
  color: string
  icon: string
  budget: number // 월 예산(원), 0 = 미설정
  sort: number
}

export type RuleMatch = 'contains' | 'exact'

export interface MerchantRule {
  id: string
  pattern: string
  match: RuleMatch
  category_id: string
  priority: number
  source: 'default' | 'user'
}

export interface SummaryInfo {
  period_from: string | null
  period_to: string | null
  total_amount: number | null
  total_count: number | null
}

export interface ImportChange {
  tx_key: string
  fields: Record<string, { before: unknown; after: unknown }>
}

export interface ImportReport {
  id: string
  file_name: string
  file_hash: string
  imported_at: string
  duplicate_file: boolean
  sheets: string[]
  period_from: string | null
  period_to: string | null
  rows_read: number
  added: number
  updated: number
  unchanged: number
  invalid: number
  errors: string[]
  validation: {
    ok: boolean | null
    expected_total: number | null
    expected_count: number | null
    actual_total: number
    actual_count: number
  }
  changes: ImportChange[]
}

export interface Store {
  transactions: Transaction[]
  categories: Category[]
  rules: MerchantRule[]
  imports: ImportReport[]
}
