import { describe, expect, it } from 'vitest'
import {
  billingSummary, budgetStatus, byCategory, byDow, byHour, detectRecurring, installmentStatus, periodRange,
  previousSameElapsed, summarize, topMerchants,
} from '../src/aggregate'
import { DEFAULT_CATEGORIES } from '../src/categorize'
import { tx } from './helpers'

describe('기간 계산', () => {
  it('[AG-01] 주: 월요일 시작 (2026-12-01 화 → 11-30 월 ~ 12-06 일)', () => {
    expect(periodRange('week', '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-12-06' })
    expect(periodRange('week', '2026-11-29')).toEqual({ from: '2026-11-23', to: '2026-11-29' }) // 일요일
  })

  it('[AG-02] 월: 말일 처리 (윤년 2028-02)', () => {
    expect(periodRange('month', '2026-11-15')).toEqual({ from: '2026-11-01', to: '2026-11-30' })
    expect(periodRange('month', '2028-02-10')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  })

  it('[AG-03] 분기 경계', () => {
    expect(periodRange('quarter', '2026-11-30')).toEqual({ from: '2026-10-01', to: '2026-12-31' })
    expect(periodRange('quarter', '2026-03-31')).toEqual({ from: '2026-01-01', to: '2026-03-31' })
    expect(periodRange('quarter', '2026-04-01')).toEqual({ from: '2026-04-01', to: '2026-06-30' })
  })

  it('[AG-04] 전월 같은 경과일 (3/31 → 2월은 말일로 자름, 연도 넘김)', () => {
    expect(previousSameElapsed('month', '2026-12-10')).toEqual({ from: '2026-11-01', to: '2026-11-10' })
    expect(previousSameElapsed('month', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(previousSameElapsed('month', '2027-01-05')).toEqual({ from: '2026-12-01', to: '2026-12-05' })
  })
})

describe('집계', () => {
  const txs = [
    tx({ approved_date: '2026-11-02', approved_time: '09:00:00', amount: 10000, category_id: 'mart', merchant_raw: '이마트' }),
    tx({ approved_date: '2026-11-02', approved_time: '12:30:00', amount: 20000, category_id: 'food', merchant_raw: '식당' }),
    tx({ approved_date: '2026-11-08', approved_time: '12:10:00', amount: 30000, category_id: 'mart', merchant_raw: '이마트' }),
    tx({ approved_date: '2026-11-09', amount: 99999, category_id: 'mart', status: 'cancelled' }),
    tx({ approved_date: '2026-10-05', amount: 40000, category_id: 'mart' }),
  ]

  it('[AG-05] 취소 거래는 합계에서 제외, 전월 같은 경과일 대비 증감', () => {
    const s = summarize(txs, 'month', '2026-11-10')
    expect(s.total).toBe(60000)
    expect(s.count).toBe(3)
    expect(s.avg).toBe(20000)
    expect(s.prevTotal).toBe(40000)
    expect(s.changeRatio).toBeCloseTo(0.5)
    expect(s.dailyAvg).toBe(6000)
    expect(s.forecast).toBe(180000)
  })

  it('[AG-06] 업종별 합계·비율 (금액 내림차순)', () => {
    const r = byCategory(txs.filter((t) => t.status === 'approved' && t.approved_date >= '2026-11-01'))
    expect(r.map((x) => [x.category_id, x.total, x.count])).toEqual([['mart', 40000, 2], ['food', 20000, 1]])
    expect(r[0].ratio).toBeCloseTo(2 / 3)
  })

  it('[AG-07] 요일(월=0)·시간대 집계', () => {
    const active = txs.slice(0, 3)
    const dow = byDow(active)
    expect(dow[0]).toBe(30000) // 2026-11-02 월
    expect(dow[6]).toBe(30000) // 2026-11-08 일
    const hour = byHour(active)
    expect(hour[9]).toBe(10000)
    expect(hour[12]).toBe(50000)
  })

  it('[AG-08] 가맹점 TOP: 금액순/횟수순', () => {
    const active = txs.slice(0, 3)
    expect(topMerchants(active, 1, 'total')[0]).toMatchObject({ merchant: '이마트', total: 40000, count: 2 })
    expect(topMerchants(active, 1, 'count')[0].merchant).toBe('이마트')
  })

  it('[AG-09] 예산 대비 사용률·초과 판정', () => {
    const cats = DEFAULT_CATEGORIES.map((c) => (c.id === 'mart' ? { ...c, budget: 30000 } : c))
    const b = budgetStatus(cats, txs.slice(0, 3))
    const mart = b.find((x) => x.category_id === 'mart')!
    expect(mart).toMatchObject({ budget: 30000, spent: 40000, over: true })
    expect(mart.ratio).toBeCloseTo(4 / 3)
    expect(b.find((x) => x.category_id === 'food')!.ratio).toBeNull()
  })

  it('[AG-10] 결제일별 청구 합계 (미정은 pending, 취소 제외)', () => {
    const r = billingSummary([
      tx({ approved_date: '2026-11-01', amount: 100, settle_date: '2026-12-13' }),
      tx({ approved_date: '2026-11-02', amount: 200, settle_date: '2026-12-13' }),
      tx({ approved_date: '2026-12-01', amount: 50, settle_date: null }),
      tx({ approved_date: '2026-11-03', amount: 999, settle_date: '2026-12-13', status: 'cancelled' }),
    ])
    expect(r).toEqual([
      { settle_date: 'pending', total: 50, count: 1 },
      { settle_date: '2026-12-13', total: 300, count: 2 },
    ])
  })

  it('[AG-11] 정기결제 감지: 매월 비슷한 날·금액 + 구독 업종', () => {
    const r = detectRecurring([
      tx({ approved_date: '2026-09-13', amount: 13500, merchant_raw: '넷플릭스' }),
      tx({ approved_date: '2026-10-13', amount: 13500, merchant_raw: '넷플릭스' }),
      tx({ approved_date: '2026-11-14', amount: 13500, merchant_raw: '넷플릭스' }),
      tx({ approved_date: '2026-10-01', amount: 5000, merchant_raw: '편의점' }),
      tx({ approved_date: '2026-11-20', amount: 40000, merchant_raw: '편의점' }),
      tx({ approved_date: '2026-11-12', amount: 14900, merchant_raw: '구글', category_id: 'subscription' }),
    ])
    expect(r.map((x) => [x.merchant, x.source])).toEqual([
      ['구글', 'category'],
      ['넷플릭스', 'pattern'],
    ])
    expect(r[1]).toMatchObject({ months: 3, avgAmount: 13500, typicalDay: 13 })
  })

  it('[AG-12] 할부 잔여 계산', () => {
    const r = installmentStatus([tx({ approved_date: '2026-10-15', amount: 300000, installment_months: 3, settle_date: '2026-11-13' })], '2026-12-01')
    expect(r[0]).toMatchObject({ months: 3, monthly: 100000, paid: 1, remaining: 2, remainingAmount: 200000 })
    expect(installmentStatus([tx({ approved_date: '2026-01-15', amount: 300000, installment_months: 3, settle_date: '2026-02-13' })], '2026-12-01')).toEqual([])
  })
})
