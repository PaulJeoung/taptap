import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { importSheets, NoTransactionSheetError } from '../src/importer'
import { readWorkbook } from '../src/xlsx'
import { byCategory } from '../src/aggregate'
import { emptyStore, meta, row, workbook } from './helpers'

// vitest 는 프로젝트 루트에서 실행됨
const SAMPLE = path.resolve('일시불+할부_카드이용내역조회.xlsx')

describe('가져오기', () => {
  it('[IM-01] 거래 시트가 없으면 NoTransactionSheetError', () => {
    expect(() => importSheets([{ name: '빈시트', rows: [['a']] }], emptyStore(), meta())).toThrow(NoTransactionSheetError)
  })

  it('[IM-02] 요약 시트와 합계·건수가 같으면 validation.ok=true', () => {
    const r = importSheets(workbook([row('2026.11.01', '10:00:00', 'A', 1000, '1'), row('2026.11.02', '10:00:00', 'B', 500, '2')], { summary: { from: '2026.11.01', to: '2026.11.30', total: 1500, count: 2 } }), emptyStore(), meta())
    expect(r.report.validation).toEqual({ ok: true, expected_total: 1500, expected_count: 2, actual_total: 1500, actual_count: 2 })
    expect(r.report.period_from).toBe('2026-11-01')
  })

  it('[IM-03] 요약과 다르면 validation.ok=false', () => {
    const r = importSheets(workbook([row('2026.11.01', '10:00:00', 'A', 1000, '1')], { summary: { from: '2026.11.01', to: '2026.11.30', total: 9999, count: 1 } }), emptyStore(), meta())
    expect(r.report.validation.ok).toBe(false)
  })

  it('[IM-04] 요약 시트가 없으면 validation.ok=null, 기간은 거래일 최소~최대', () => {
    const r = importSheets(workbook([row('2026.11.05', '10:00:00', 'A', 1, '1'), row('2026.11.01', '10:00:00', 'B', 1, '2')]), emptyStore(), meta())
    expect(r.report.validation.ok).toBeNull()
    expect([r.report.period_from, r.report.period_to]).toEqual(['2026-11-01', '2026-11-05'])
  })

  it('[IM-05] 가져오기 이력이 최신순으로 쌓인다', () => {
    const a = importSheets(workbook([row('2026.11.01', '10:00:00', 'A', 1, '1')]), emptyStore(), meta({ importId: 'first' }))
    const b = importSheets(workbook([row('2026.11.01', '10:00:00', 'A', 1, '1')]), a.store, meta({ importId: 'second' }))
    expect(b.store.imports.map((i) => i.id)).toEqual(['second', 'first'])
  })

  it.skipIf(!existsSync(SAMPLE))('[IM-06] 실데이터: 샘플 엑셀 51건 / 1,577,730원 일치, 재가져오기 중복 0건', () => {
    const sheets = readWorkbook(new Uint8Array(readFileSync(SAMPLE)))
    const a = importSheets(sheets, emptyStore(), meta())
    expect(a.report).toMatchObject({ sheets: ['■ 국내이용내역'], added: 51, invalid: 0, period_from: '2026-11-01', period_to: '2026-12-01' })
    expect(a.report.validation).toMatchObject({ ok: true, expected_total: 1577730, actual_total: 1577730, expected_count: 51 })
    const b = importSheets(sheets, a.store, meta())
    expect(b.report).toMatchObject({ added: 0, updated: 0, unchanged: 51 })
    expect(new Set(a.store.transactions.map((t) => t.tx_key)).size).toBe(51)
    const pending = a.store.transactions.filter((t) => t.settle_date === null)
    expect(pending.map((t) => t.approved_date)).toEqual(['2026-12-01'])
    const uncategorized = byCategory(a.store.transactions).find((c) => c.category_id === 'uncategorized')
    expect(uncategorized?.count).toBe(3)
  })
})

describe('가져오기 2단계 분리 (DB 조회 최소화)', () => {
  it('[IM-07] 이번 파일 키에 해당하는 기존 거래만 줘도 전체를 준 것과 결과가 같다', async () => {
    const { prepareImport, applyImport } = await import('../src/importer')
    const base = importSheets(workbook([row('2026.10.01', '10:00:00', 'X', 9, '9'), row('2026.11.01', '10:00:00', 'A', 1000, '1', ' ')]), emptyStore(), meta())
    const prep = prepareImport(workbook([row('2026.11.01', '10:00:00', 'A', 1000, '1', '20261213'), row('2026.11.02', '10:00:00', 'B', 500, '2')]))
    const keys = new Set(prep.parsed.map((t) => t.tx_key))
    const m = { importId: 'i', fileName: 'f', fileHash: 'h', now: 'NOW', newId: () => 'new' }
    const full = applyImport(prep, base.store, m)
    const partial = applyImport(prep, { ...base.store, transactions: base.store.transactions.filter((t) => keys.has(t.tx_key)), imports: [] }, { ...m, duplicateFile: false })
    expect(partial.report).toEqual(full.report)
    const changed = (s: typeof full.store) => s.transactions.filter((t) => t.updated_at === 'NOW')
    expect(changed(partial.store)).toEqual(changed(full.store))
    expect(changed(full.store)).toHaveLength(2) // 신규 1 + 결제일 갱신 1
  })

  it('[IM-08] duplicateFile 을 직접 넘기면 이력 없이도 같은 파일 표시', async () => {
    const { prepareImport, applyImport } = await import('../src/importer')
    const prep = prepareImport(workbook([row('2026.11.01', '10:00:00', 'A', 1, '1')]))
    expect(applyImport(prep, emptyStore(), { ...meta(), duplicateFile: true }).report.duplicate_file).toBe(true)
  })
})
