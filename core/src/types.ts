/** 엑셀 한 시트를 2차원 배열로 표현 (라이브러리 독립) */
export interface Sheet {
  name: string
  rows: unknown[][]
}

export type TxStatus = 'approved' | 'cancelled'
export type CategorySource = 'rule' | 'manual'

/** 엑셀 1행을 정규화한 결과 (저장 전) */
/** 양식 CSV 등에서 행마다 지정된 추가 값 */
export interface RowExtra {
  category?: string
  method?: string
  member?: string
  memo?: string
}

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
  extra?: RowExtra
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
  /** 사용한 구성원 (없으면 공동) */
  member_id: string | null
  /** 결제수단 (payment_sources.id) */
  source_id: string | null
  method: PayMethod
  origin: TxOrigin
  /** 개인 가계부에서 올라온 거래면 그 기록 id */
  ledger_entry_id: string | null
}

export type PayMethod = 'card' | 'cash' | 'transfer'
export type TxOrigin = 'import' | 'manual' | 'csv' | 'ledger'
export type SourceKind = 'card' | 'bank' | 'cash' | 'other'

/** 결제수단: 카드·은행 계좌·현금 */
export interface PaymentSource {
  id: string
  kind: SourceKind
  institution: string // 기관 코드 (samsung_card, kb_bank, cash …)
  name: string
  last4: string | null
  member_id: string | null
  active: boolean
  sort: number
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
  profile_id?: string
  profile_name?: string
  format?: string
  source_ids?: string[]
}

export interface Store {
  transactions: Transaction[]
  categories: Category[]
  rules: MerchantRule[]
  imports: ImportReport[]
  sources?: PaymentSource[]
}

/** 가족 구성원 (화면·API 공개용 — 번호 해시 제외) */
export interface Member {
  id: string
  name: string
  role: string
  color: string
  sort: number
  active: boolean
  has_pin: boolean
  must_change: boolean
}

/** 저장용 구성원 (번호 해시 포함, 서버 밖으로 내보내지 않음) */
export interface MemberRow extends Omit<Member, 'has_pin'> {
  pin_hash: string | null
  pin_set_at: string | null
}

export interface LedgerEntry {
  id: string
  member_id: string
  date: string // YYYY-MM-DD
  amount: number // 원, 양수
  category_id: string
  memo: string
  created_at: string
  updated_at: string
  /** 가족 거래내역에도 포함 (기본 true) */
  share_to_family: boolean
  source_id: string | null
}

export type SettlementSection = 'income' | 'loan' | 'saving' | 'common' | 'member' | 'other' | 'balance'
export type SettlementSource = 'manual' | 'text' | 'card' | 'ledger'

export interface SettlementItem {
  id: string
  section: SettlementSection
  section_label: string
  member_id: string | null
  name: string
  amount: number
  balance: number | null
  note: string
  sort: number
  source: SettlementSource
}

export interface Settlement {
  month: string // YYYY-MM
  memo: string
  items: SettlementItem[]
  updated_at: string
}
