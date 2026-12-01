import type { ImportReport, ParsedTx, Sheet, Store } from './types'
import { findSummary, findTransactionSheets } from './sheetDetect'
import { parseTxSheet } from './parse'
import { assignKeys, mergeTransactions } from './dedupe'
import { categorize, sortRules } from './categorize'

export class NoTransactionSheetError extends Error {
  constructor(sheetNames: string[]) {
    super(`거래내역 시트를 찾지 못했습니다. (시트: ${sheetNames.join(', ') || '없음'})`)
    this.name = 'NoTransactionSheetError'
  }
}

export interface ImportMeta {
  importId: string
  fileName: string
  fileHash: string
  now: string
  newId: () => string
}

/** 순수 함수: 엑셀 시트들 + 현재 저장소 → 새 저장소 + 가져오기 리포트 */
export function importSheets(sheets: Sheet[], store: Store, meta: ImportMeta): { store: Store; report: ImportReport } {
  const txSheets = findTransactionSheets(sheets)
  if (txSheets.length === 0) throw new NoTransactionSheetError(sheets.map((s) => s.name))

  const summary = findSummary(sheets)
  const rows: Omit<ParsedTx, 'tx_key'>[] = []
  const errors: string[] = []
  let read = 0
  for (const ts of txSheets) {
    const r = parseTxSheet(ts)
    rows.push(...r.rows)
    errors.push(...r.errors)
    read += r.read
  }
  const parsed = assignKeys(rows)

  const rules = sortRules(store.rules)
  const merged = mergeTransactions(store.transactions, parsed, {
    importId: meta.importId,
    now: meta.now,
    newId: meta.newId,
    categorize: (m) => categorize(m, rules),
  })

  const actualTotal = parsed.reduce((s, t) => s + t.amount, 0)
  const expTotal = summary?.total_amount ?? null
  const expCount = summary?.total_count ?? null
  const dates = parsed.map((p) => p.approved_date).sort()

  const report: ImportReport = {
    id: meta.importId,
    file_name: meta.fileName,
    file_hash: meta.fileHash,
    imported_at: meta.now,
    duplicate_file: store.imports.some((i) => i.file_hash === meta.fileHash),
    sheets: txSheets.map((t) => t.sheet.name),
    period_from: summary?.period_from ?? dates[0] ?? null,
    period_to: summary?.period_to ?? dates[dates.length - 1] ?? null,
    rows_read: read,
    added: merged.added,
    updated: merged.updated,
    unchanged: merged.unchanged,
    invalid: errors.length,
    errors,
    validation: {
      ok: expTotal === null && expCount === null ? null : (expTotal === null || expTotal === actualTotal) && (expCount === null || expCount === parsed.length),
      expected_total: expTotal,
      expected_count: expCount,
      actual_total: actualTotal,
      actual_count: parsed.length,
    },
    changes: merged.changes,
  }

  return {
    store: { ...store, transactions: merged.transactions, imports: [report, ...store.imports] },
    report,
  }
}

/** 규칙 변경 후 자동분류(rule) 거래만 다시 분류. 수동 지정(manual)은 유지 */
export function reapplyRules(store: Store, now: string): { store: Store; changed: number } {
  const rules = sortRules(store.rules)
  let changed = 0
  const transactions = store.transactions.map((t) => {
    if (t.category_source === 'manual') return t
    const c = categorize(t.merchant_raw, rules)
    if (c === t.category_id) return t
    changed++
    return { ...t, category_id: c, updated_at: now }
  })
  return { store: { ...store, transactions }, changed }
}
