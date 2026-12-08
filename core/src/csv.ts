import type { Transaction } from './types'

export const BOM = '﻿'

/** DB import용 컬럼 순서 (db/schema.sql 의 transactions 테이블과 동일) */
export const TX_COLUMNS: (keyof Transaction)[] = [
  'id',
  'tx_key',
  'card_last4',
  'member_type',
  'approved_at',
  'approved_date',
  'approved_time',
  'merchant_raw',
  'merchant_norm',
  'amount',
  'installment_type',
  'installment_months',
  'approval_no',
  'status',
  'cancel_raw',
  'points_used',
  'settle_date',
  'category_id',
  'category_source',
  'memo',
  'tags',
  'region',
  'source_import_id',
  'created_at',
  'updated_at',
  'member_id',
  'source_id',
  'method',
  'origin',
  'ledger_entry_id',
]

export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  const s = Array.isArray(v) ? v.join('|') : String(v)
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** UTF-8 BOM 포함 CSV (엑셀에서 한글 깨짐 방지), 줄바꿈 CRLF */
export function toCsv<T extends object>(rows: T[], columns: (keyof T)[]): string {
  const lines = [columns.map((c) => csvCell(String(c))).join(',')]
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c])).join(','))
  return BOM + lines.join('\r\n') + '\r\n'
}

export const transactionsToCsv = (txs: Transaction[]) => toCsv(txs, TX_COLUMNS)

/** 간단한 CSV 파서 (테스트·역변환 확인용) */
export function parseCsv(text: string): string[][] {
  const src = text.startsWith(BOM) ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (q) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') q = false
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}
