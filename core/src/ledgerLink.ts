/**
 * 개인 가계부 기록 ↔ 가족 거래내역 연결
 * 기록의 "가족 거래내역에 포함"이 켜져 있으면 같은 내용의 거래를 하나 만들어 둠 (기록이 원본).
 */
import type { LedgerEntry, Transaction } from './types'
import { CASH_SOURCE_ID } from './institutions'

export const ledgerTxId = (entryId: string) => `tx_le_${entryId}`

export function ledgerToTransaction(e: LedgerEntry, categoryName: string, prev?: Transaction | null): Transaction {
  const label = e.memo || categoryName
  return {
    id: prev?.id ?? ledgerTxId(e.id),
    tx_key: `ledger|${e.id}`,
    card_last4: '',
    member_type: '',
    approved_date: e.date,
    approved_time: '00:00:00',
    approved_at: `${e.date}T00:00:00+09:00`,
    merchant_raw: label,
    merchant_norm: label,
    amount: e.amount,
    installment_type: '현금',
    installment_months: 0,
    approval_no: '',
    status: 'approved',
    cancel_raw: '',
    points_used: 0,
    settle_date: null,
    region: '국내',
    category_id: e.category_id,
    category_source: 'manual',
    memo: '',
    tags: [],
    source_import_id: '',
    created_at: prev?.created_at ?? e.created_at,
    updated_at: e.updated_at,
    member_id: e.member_id,
    source_id: e.source_id ?? CASH_SOURCE_ID,
    method: 'cash',
    origin: 'ledger',
    ledger_entry_id: e.id,
  }
}
