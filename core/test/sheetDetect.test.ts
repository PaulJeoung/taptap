import { describe, expect, it } from 'vitest'
import { findSummary, findTransactionSheets, mapColumns } from '../src/sheetDetect'
import { HEADER, row, workbook } from './helpers'

describe('시트 탐지', () => {
  it('[SD-01] ■ 접두 시트명이어도 헤더로 거래 시트를 찾는다', () => {
    const found = findTransactionSheets(workbook([row('2026.11.01', '12:00:00', '쿠팡', 1000, '1')], { summary: { from: '2026.11.01', to: '2026.11.30', total: 1000, count: 1 } }))
    expect(found).toHaveLength(1)
    expect(found[0].sheet.name).toBe('■ 국내이용내역')
    expect(found[0].headerRow).toBe(0)
    expect(found[0].region).toBe('국내')
  })

  it('[SD-02] 시트 순서가 바뀌고 헤더 위에 제목 행이 있어도 찾는다', () => {
    const sheets = [
      { name: '거래', rows: [['카드 이용내역'], [], HEADER, row('2026.11.01', '12:00:00', 'A', 1, '1')] },
      { name: '요약', rows: [['조회기간', '금액합계(원)'], ['x', 1]] },
    ]
    const found = findTransactionSheets(sheets)
    expect(found).toHaveLength(1)
    expect(found[0].headerRow).toBe(2)
  })

  it('[SD-03] 해외이용내역 시트가 추가되면 함께 수집하고 region=해외', () => {
    const sheets = [
      ...workbook([row('2026.11.01', '12:00:00', 'A', 1, '1')]),
      { name: '■ 해외이용내역', rows: [['카드번호', '승인일자', '승인시각', '가맹점명', '승인금액(US$)', '원화환산금액(원)', '승인번호'], ['1234', '2026.11.02', '10:00:00', 'AMAZON', 10, 13500, 'A1']] },
    ]
    const found = findTransactionSheets(sheets)
    expect(found.map((f) => f.region)).toEqual(['국내', '해외'])
    expect(found[1].columns.amount).toBe(5) // 원화환산금액 우선
  })

  it('[SD-04] 거래 시트가 없으면 빈 배열', () => {
    expect(findTransactionSheets([{ name: 'x', rows: [['a', 'b'], [1, 2]] }])).toEqual([])
  })

  it('[SD-05] 컬럼 매핑: (원) 단위 표기 제거, 별칭 인식', () => {
    const m = mapColumns(HEADER)
    expect(m).toMatchObject({ card_no: 0, member_type: 1, date: 2, time: 3, merchant: 4, amount: 5, installment_type: 6, installment_months: 7, approval_no: 8, cancel: 9, points: 10, settle_date: 11 })
  })

  it('[SD-06] 요약 시트에서 조회기간·합계·건수 추출', () => {
    const s = findSummary(workbook([], { summary: { from: '2026.11.01', to: '2026.12.01', total: 1577730, count: 51 } }))
    expect(s).toEqual({ period_from: '2026-11-01', period_to: '2026-12-01', total_amount: 1577730, total_count: 51 })
  })

  it('[SD-07] 요약 시트가 없으면 null', () => {
    expect(findSummary(workbook([]))).toBeNull()
  })
})
