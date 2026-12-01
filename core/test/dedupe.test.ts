import { describe, expect, it } from 'vitest'
import { importSheets } from '../src/importer'
import { assignKeys, makeTxKey } from '../src/dedupe'
import { emptyStore, meta, row, workbook } from './helpers'

const base = { card_last4: '3109', approved_date: '2026-11-30', approved_time: '17:18:46', merchant_norm: '쿠팡', amount: 16630 }

describe('중복키', () => {
  it('[DD-01] 승인번호가 있으면 카드|일자|승인번호', () => {
    expect(makeTxKey({ ...base, approval_no: '56120387' })).toBe('3109|2026-11-30|56120387')
  })

  it('[DD-02] 승인번호가 없으면 카드|일시|가맹점|금액', () => {
    expect(makeTxKey({ ...base, approval_no: '' })).toBe('3109|2026-11-30T17:18:46|쿠팡|16630')
  })

  it('[DD-03] 음수(부분취소) 행은 원거래와 키가 다르다', () => {
    expect(makeTxKey({ ...base, approval_no: '1', amount: -100 })).not.toBe(makeTxKey({ ...base, approval_no: '1' }))
  })

  it('[DD-04] 한 파일 안의 같은 키는 #2로 구분 (같은 가맹점·같은 금액 연속 결제)', () => {
    const r = { ...base, approval_no: '', member_type: '', approved_at: '', merchant_raw: '', installment_type: '', installment_months: 0, status: 'approved' as const, cancel_raw: '', points_used: 0, settle_date: null, region: '국내' }
    const keys = assignKeys([r, r]).map((x) => x.tx_key)
    expect(keys[1]).toBe(`${keys[0]}#2`)
  })
})

describe('병합(upsert)', () => {
  const rowsA = [
    row('2026.11.22', '10:30:38', '상품권_NICEP', 1680, '27593268'),
    row('2026.11.22', '10:29:34', '상품권_NICEP', 1680, '45459263'), // 같은 날·같은 금액이지만 승인번호가 다름
    row('2026.11.30', '17:18:46', '쿠팡', 16630, '56120387'),
  ]

  it('[DD-05] 같은 파일을 두 번 가져와도 거래는 늘지 않는다', () => {
    const wb = workbook(rowsA)
    const first = importSheets(wb, emptyStore(), meta({ fileHash: 'same' }))
    const second = importSheets(wb, first.store, meta({ fileHash: 'same' }))
    expect(first.report.added).toBe(3)
    expect(second.report).toMatchObject({ added: 0, updated: 0, unchanged: 3, duplicate_file: true })
    expect(second.store.transactions).toHaveLength(3)
  })

  it('[DD-06] 같은 날·같은 금액이라도 승인번호가 다르면 별개 거래', () => {
    const r = importSheets(workbook(rowsA), emptyStore(), meta())
    expect(r.store.transactions.filter((t) => t.merchant_raw === '상품권_NICEP')).toHaveLength(2)
  })

  it('[DD-07] 기간이 겹치는 두 파일 → 겹친 부분만 건너뛰고 새 거래만 추가', () => {
    const fileA = workbook([row('2026.11.01', '10:00:00', 'A', 1000, '1'), row('2026.11.15', '10:00:00', 'B', 2000, '2')])
    const fileB = workbook([row('2026.11.15', '10:00:00', 'B', 2000, '2'), row('2026.11.30', '10:00:00', 'C', 3000, '3')])
    const a = importSheets(fileA, emptyStore(), meta())
    const b = importSheets(fileB, a.store, meta())
    expect(b.report).toMatchObject({ added: 1, unchanged: 1, updated: 0 })
    expect(b.store.transactions.map((t) => t.merchant_raw)).toEqual(['C', 'B', 'A']) // 최신순 정렬
  })

  it('[DD-08] 결제일이 나중에 채워지면 갱신(update)되고 변경 내역이 남는다', () => {
    const a = importSheets(workbook([row('2026.12.01', '13:32:42', '쿠팡', 8480, '97227952', ' ')]), emptyStore(), meta())
    const b = importSheets(workbook([row('2026.12.01', '13:32:42', '쿠팡', 8480, '97227952', '20270113')]), a.store, meta())
    expect(b.report).toMatchObject({ added: 0, updated: 1 })
    expect(b.report.changes[0].fields.settle_date).toEqual({ before: null, after: '2027-01-13' })
    expect(b.store.transactions[0].id).toBe(a.store.transactions[0].id) // id 유지
  })

  it('[DD-09] 취소로 바뀌면 status=cancelled 로 갱신', () => {
    const a = importSheets(workbook([row('2026.11.10', '10:00:00', 'A', 5000, '9')]), emptyStore(), meta())
    const b = importSheets(workbook([row('2026.11.10', '10:00:00', 'A', 5000, '9', '20261213', '취소')]), a.store, meta())
    expect(b.store.transactions[0].status).toBe('cancelled')
    expect(b.report.updated).toBe(1)
  })

  it('[DD-10] 갱신 시 사용자가 입력한 메모·수동 업종은 유지', () => {
    const a = importSheets(workbook([row('2026.12.01', '13:32:42', '쿠팡', 8480, '1', ' ')]), emptyStore(), meta())
    const edited = { ...a.store, transactions: a.store.transactions.map((t) => ({ ...t, memo: '기저귀', category_id: 'kids', category_source: 'manual' as const })) }
    const b = importSheets(workbook([row('2026.12.01', '13:32:42', '쿠팡', 8480, '1', '20270113')]), edited, meta())
    expect(b.store.transactions[0]).toMatchObject({ memo: '기저귀', category_id: 'kids', category_source: 'manual', settle_date: '2027-01-13' })
  })

  it('[DD-11] 승인번호 없는 행도 재가져오기 시 중복되지 않는다', () => {
    const wb = workbook([row('2026.11.10', '10:00:00', 'A', 5000, '')])
    const a = importSheets(wb, emptyStore(), meta())
    const b = importSheets(wb, a.store, meta())
    expect(b.store.transactions).toHaveLength(1)
  })
})
