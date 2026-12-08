import type { ImportReport, ParsedTx, Sheet, Store, Transaction } from './types'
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
  /** 저장소가 이력 전체를 주지 않을 때 같은 파일 여부를 직접 전달 */
  duplicateFile?: boolean
  /** 새 거래에 결제수단 등을 붙이는 함수 (프로필 가져오기) */
  decorate?: (inc: ParsedTx) => Partial<Transaction>
}

/** 1단계: 엑셀 시트 → 정규화된 거래 목록 (DB 조회 전에 중복키를 알기 위해 분리) */
export interface PreparedImport {
  parsed: ParsedTx[]
  errors: string[]
  read: number
  sheetNames: string[]
  summary: ReturnType<typeof findSummary>
}

export function prepareImport(sheets: Sheet[]): PreparedImport {
  const txSheets = findTransactionSheets(sheets)
  if (txSheets.length === 0) throw new NoTransactionSheetError(sheets.map((s) => s.name))
  const rows: Omit<ParsedTx, 'tx_key'>[] = []
  const errors: string[] = []
  let read = 0
  for (const ts of txSheets) {
    const r = parseTxSheet(ts)
    rows.push(...r.rows)
    errors.push(...r.errors)
    read += r.read
  }
  return { parsed: assignKeys(rows), errors, read, sheetNames: txSheets.map((t) => t.sheet.name), summary: findSummary(sheets) }
}

/** 순수 함수: 엑셀 시트들 + 현재 저장소 → 새 저장소 + 가져오기 리포트 */
export function importSheets(sheets: Sheet[], store: Store, meta: ImportMeta): { store: Store; report: ImportReport } {
  return applyImport(prepareImport(sheets), store, meta)
}

/**
 * 2단계: 정규화된 거래를 저장소에 병합.
 * store.transactions 는 전체가 아니어도 됨 (이번 파일의 tx_key 에 해당하는 기존 거래만 있어도 결과 동일)
 */
export function applyImport(prep: PreparedImport, store: Store, meta: ImportMeta): { store: Store; report: ImportReport } {
  const { parsed, errors, read, summary } = prep
  const rules = sortRules(store.rules)
  const merged = mergeTransactions(store.transactions, parsed, {
    importId: meta.importId,
    now: meta.now,
    newId: meta.newId,
    categorize: (m) => categorize(m, rules),
    decorate: meta.decorate,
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
    duplicate_file: meta.duplicateFile ?? store.imports.some((i) => i.file_hash === meta.fileHash),
    sheets: prep.sheetNames,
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
