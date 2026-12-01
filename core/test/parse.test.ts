import { describe, expect, it } from 'vitest'
import { cardLast4, isCancelled, parseAmount, parseApprovalNo, parseDate, parseSettleDate, parseTime, parseTxSheet } from '../src/parse'
import { findTransactionSheets } from '../src/sheetDetect'
import { row, workbook } from './helpers'

describe('값 파싱', () => {
  it('[PA-01] 날짜: YYYY.MM.DD / YYYY-MM-DD / YYYYMMDD / Date / 엑셀 일련번호', () => {
    expect(parseDate('2026.11.30')).toBe('2026-11-30')
    expect(parseDate('2026-1-5')).toBe('2026-01-05')
    expect(parseDate('20261213')).toBe('2026-12-13')
    expect(parseDate(new Date(2026, 10, 30))).toBe('2026-11-30')
    expect(parseDate(46356)).toBe('2026-11-30')
  })

  it('[PA-02] 날짜: 잘못된 값은 null', () => {
    expect(parseDate('')).toBeNull()
    expect(parseDate('합계')).toBeNull()
    expect(parseDate('2026.13.01')).toBeNull()
  })

  it('[PA-03] 시각: HH:MM:SS / HH:MM / 엑셀 소수 / 빈값', () => {
    expect(parseTime('07:35:57')).toBe('07:35:57')
    expect(parseTime('7:05')).toBe('07:05:00')
    expect(parseTime(0.5)).toBe('12:00:00')
    expect(parseTime('')).toBe('00:00:00')
  })

  it('[PA-04] 금액: float → 정수, 쉼표·원 제거, 음수 유지', () => {
    expect(parseAmount(8480.0)).toBe(8480)
    expect(parseAmount('1,234원')).toBe(1234)
    expect(parseAmount('-5,000')).toBe(-5000)
    expect(parseAmount('')).toBeNull()
    expect(parseAmount('abc')).toBeNull()
  })

  it('[PA-05] 승인번호 앞자리 0 보존, 숫자로 읽히면 8자리 패딩', () => {
    expect(parseApprovalNo('00908234')).toBe('00908234')
    expect(parseApprovalNo(908234)).toBe('00908234')
  })

  it('[PA-06] 결제일: 공백은 null, YYYYMMDD 변환', () => {
    expect(parseSettleDate(' ')).toBeNull()
    expect(parseSettleDate('20261213')).toBe('2026-12-13')
  })

  it('[PA-07] 취소여부 판정', () => {
    expect(isCancelled('-')).toBe(false)
    expect(isCancelled('')).toBe(false)
    expect(isCancelled('취소')).toBe(true)
    expect(isCancelled('승인취소')).toBe(true)
    expect(isCancelled('Y')).toBe(true)
  })

  it('[PA-08] 카드번호는 끝 4자리만', () => {
    expect(cardLast4('536648******3109')).toBe('3109')
  })
})

describe('시트 파싱', () => {
  const parse = (rows: Parameters<typeof workbook>[0]) => parseTxSheet(findTransactionSheets(workbook(rows))[0])

  it('[PA-09] 정상 행을 정규화', () => {
    const r = parse([row('2026.12.01', '13:32:42', '(주)이마트 동백점', 8480, '97227952', ' ')])
    expect(r.errors).toEqual([])
    expect(r.rows[0]).toMatchObject({
      card_last4: '3109',
      approved_date: '2026-12-01',
      approved_at: '2026-12-01T13:32:42+09:00',
      merchant_raw: '(주)이마트 동백점',
      merchant_norm: '이마트 동백점',
      amount: 8480,
      settle_date: null,
      status: 'approved',
      installment_months: 0,
      region: '국내',
    })
  })

  it('[PA-10] 빈 행·합계 행은 건너뛰고, 형식 오류 행은 오류로 보고', () => {
    const r = parse([
      row('2026.11.01', '10:00:00', 'A', 1000, '1'),
      ['', '', '', '', '', 0, '', '', '', '', 0, ''] as never,
      row('합계', '', '', 1000, ''),
      row('잘못된날짜', '10:00:00', 'B', 1000, '2'),
      row('2026.11.02', '10:00:00', '', 1000, '3'),
    ])
    expect(r.rows).toHaveLength(1)
    expect(r.errors).toHaveLength(2)
    expect(r.errors[0]).toMatch(/승인일자/)
    expect(r.errors[1]).toMatch(/가맹점명/)
  })

  it('[PA-11] 할부·취소 행', () => {
    const r = parse([row('2026.11.01', '10:00:00', 'A', 300000, '1', '20261213', '취소', '3')])
    expect(r.rows[0]).toMatchObject({ installment_months: 3, status: 'cancelled', cancel_raw: '취소' })
  })
})
