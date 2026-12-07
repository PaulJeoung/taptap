import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MEMBERS, formatSettlementAmount, inferMonth, isBoo, isPraise, isValidPin, parseAmountToken, parseSettlementText,
  periodReport, sectionsToItems, settlementToText, settlementTotals, suggestCommon,
} from '../src/family'
import { tx } from './helpers'

/** 실제 정산과 형식만 같은 가상 예시 (실제 금액·이름은 넣지 않음) */
const SAMPLE = `<3월 정산>

*수입 3,742,300
폴턍 300
찡코 412,300
아이 수당 10
용돈 20(할머니)
당근 3

*대출 1,350,000
아파트 1,250,000(잔액 100,000,000)
지인 10(잔액 200)

*저축 600,000
여행 10
적금 50

*공동 1,234,560
장보기 400,000
외식 300,000
관리비 234,560
경조사 30

*폴턍 500,000

*찡코 210,000
용돈 10
보험 110,000

*럭키 99,000
어린이집 99,000

*잔액
예금 5,000,000
자유 100
`

describe('정산 금액 규칙', () => {
  it('[ST-01] 쉼표 있으면 원, 쉼표 없고 1만 미만이면 만원, 1만 이상은 원(모호)', () => {
    expect(parseAmountToken('412,300')).toEqual({ amount: 412_300, unit: 'won' })
    expect(parseAmountToken('300')).toEqual({ amount: 3_000_000, unit: 'manwon' })
    expect(parseAmountToken('1')).toEqual({ amount: 10_000, unit: 'manwon' })
    expect(parseAmountToken('18040')).toEqual({ amount: 18_040, unit: 'ambiguous' })
  })

  it('[ST-02] 월 추론: 연도 생략 시 기준일보다 미래 달이면 작년', () => {
    expect(inferMonth('<11월 정산>', '2026-12-07')).toBe('2026-11')
    expect(inferMonth('<12월 정산>', '2027-01-05')).toBe('2026-12')
    expect(inferMonth('<2025년 3월 정산>', '2026-12-07')).toBe('2025-03')
    expect(inferMonth('정산', '2026-12-07')).toBeNull()
  })

  it('[ST-03] 텍스트 → 섹션 구분 (수입/대출/저축/공동/구성원/잔액), 구성원 이름 인식', () => {
    const p = parseSettlementText(SAMPLE, DEFAULT_MEMBERS, '2026-12-07')
    expect(p.month).toBe('2026-03')
    expect(p.sections.map((s) => [s.label, s.section, s.member_id])).toEqual([
      ['수입', 'income', null], ['대출', 'loan', null], ['저축', 'saving', null], ['공동', 'common', null],
      ['폴턍', 'member', 'm1'], ['찡코', 'member', 'm2'], ['럭키', 'member', 'm3'], ['잔액', 'balance', null],
    ])
    expect(p.warnings).toEqual([])
  })

  it('[ST-04] 모든 섹션 합계 대조 일치, 합계만 있는 섹션은 "합계" 항목 1개', () => {
    const p = parseSettlementText(SAMPLE, DEFAULT_MEMBERS, '2026-12-07')
    expect(p.checks.filter((c) => c.ok === false)).toEqual([])
    expect(p.checks.find((c) => c.label === '잔액')!.ok).toBeNull()
    expect(p.sections.find((s) => s.label === '폴턍')!.items).toEqual([{ name: '합계', amount: 500_000, balance: null, note: '' }])
  })

  it('[ST-05] 괄호 메모·대출 잔액 분리 (잔액도 만원 규칙)', () => {
    const p = parseSettlementText(SAMPLE, DEFAULT_MEMBERS, '2026-12-07')
    const loan = p.sections.find((s) => s.label === '대출')!.items
    expect(loan).toEqual([
      { name: '아파트', amount: 1_250_000, balance: 100_000_000, note: '' },
      { name: '지인', amount: 100_000, balance: 2_000_000, note: '' },
    ])
    expect(p.sections[0].items.find((i) => i.name === '용돈')).toMatchObject({ amount: 200_000, note: '할머니' })
    expect(p.sections[0].items.find((i) => i.name === '아이 수당')!.amount).toBe(100_000) // 이름에 공백
  })

  it('[ST-06] 합계 대조 불일치·읽지 못한 줄은 경고', () => {
    const p = parseSettlementText('<3월 정산>\n*공동 100,000\n장보기 50,000\n이상한줄\n', DEFAULT_MEMBERS, '2026-12-07')
    expect(p.checks[0]).toEqual({ label: '공동', headerTotal: 100_000, itemSum: 50_000, ok: false })
    expect(p.warnings.some((w) => w.includes('이상한줄'))).toBe(true)
  })

  it('[ST-07] 수입·지출·수지·대출잔액·통장잔액 계산', () => {
    const p = parseSettlementText(SAMPLE, DEFAULT_MEMBERS, '2026-12-07')
    let i = 0
    const t = settlementTotals(sectionsToItems(p.sections, () => `x${i++}`))
    expect(t.income).toBe(3_742_300)
    expect(t.expense).toBe(1_350_000 + 600_000 + 1_234_560 + 500_000 + 210_000 + 99_000)
    expect(t.net).toBe(t.income - t.expense)
    expect(t.loanBalance).toBe(102_000_000)
    expect(t.assets).toBe(6_000_000)
  })

  it('[ST-08] 저장된 정산 → 같은 형식 텍스트 → 다시 읽으면 동일 (왕복)', () => {
    const p = parseSettlementText(SAMPLE, DEFAULT_MEMBERS, '2026-12-07')
    let i = 0
    const text = settlementToText('2026-03', sectionsToItems(p.sections, () => `x${i++}`))
    expect(parseSettlementText(text, DEFAULT_MEMBERS, '2026-12-07').sections).toEqual(p.sections)
    expect(text).toContain('폴턍 300')
    expect(text).toContain('아파트 125(잔액 100,000,000)') // 만원 단위로 떨어지면 만원 표기
    expect(formatSettlementAmount(10_000)).toBe('1')
    expect(formatSettlementAmount(3_360)).toBe('3,360')
  })

  it('[ST-09] 카드 → 공동 항목 제안: 공동(지정 안 된) 승인 거래만, 업종 연결대로 합산', () => {
    const txs = [
      tx({ approved_date: '2026-03-02', amount: 10_000, category_id: 'mart' }),
      tx({ approved_date: '2026-03-03', amount: 5_000, category_id: 'online' }),
      tx({ approved_date: '2026-03-04', amount: 7_000, category_id: 'delivery' }),
      tx({ approved_date: '2026-03-05', amount: 9_999, category_id: 'mart', member_id: 'm1' }), // 개인 지정 → 제외
      tx({ approved_date: '2026-03-06', amount: 8_888, category_id: 'mart', status: 'cancelled' }), // 취소 → 제외
      tx({ approved_date: '2026-04-01', amount: 1_000, category_id: 'mart' }), // 다른 달 → 제외
    ]
    expect(suggestCommon(txs, '2026-03', { mart: '장보기', online: '장보기', delivery: '외식' })).toEqual([
      { name: '장보기', amount: 15_000 },
      { name: '외식', amount: 7_000 },
    ])
  })
})

describe('개인 가계부 칭찬·야유', () => {
  it('[LG-01] 칭찬: 10% 이상 그리고 1만원 이상 감소', () => {
    expect(isPraise(90_000, 100_000)).toBe(true) // -10%, -1만
    expect(isPraise(91_000, 100_000)).toBe(false) // -9%
    expect(isPraise(5_000, 14_000)).toBe(false) // -64% 지만 9천원
    expect(isPraise(0, 10_000)).toBe(true)
    expect(isPraise(0, 0)).toBe(false)
  })

  it('[LG-02] 야유: 10% 이상 증가 (이전 지출이 있을 때만)', () => {
    expect(isBoo(110_000, 100_000)).toBe(true)
    expect(isBoo(109_000, 100_000)).toBe(false)
    expect(isBoo(50_000, 0)).toBe(false)
  })

  it('[LG-03] 기간 리포트: 이번 달(기준일까지) vs 지난달 같은 경과일, 분류별 칭찬·야유', () => {
    const items = [
      { date: '2026-11-03', amount: 100_000, category_id: 'food' },
      { date: '2026-11-05', amount: 20_000, category_id: 'living' },
      { date: '2026-11-25', amount: 999_999, category_id: 'food' }, // 지난달이지만 기준일(10일) 이후라 비교 제외
      { date: '2026-12-02', amount: 50_000, category_id: 'food' }, // 외식 -50% → 칭찬
      { date: '2026-12-04', amount: 30_000, category_id: 'living' }, // 생활 +50% → 야유
      { date: '2026-12-15', amount: 777, category_id: 'food' }, // 기준일 이후 → 제외
    ]
    const r = periodReport(items, 'month', '2026-12-10')
    expect(r.range).toEqual({ from: '2026-12-01', to: '2026-12-10' })
    expect(r.prevRange).toEqual({ from: '2026-11-01', to: '2026-11-10' })
    expect([r.total, r.prevTotal, r.count]).toEqual([80_000, 120_000, 2])
    expect(r.praise.map((c) => c.category_id)).toEqual(['food'])
    expect(r.boo.map((c) => c.category_id)).toEqual(['living'])
    expect(r.totalPraise).toBe(true) // 전체 -33%, -4만
    expect(r.totalBoo).toBe(false)
  })

  it('[LG-04] 주간 리포트: 월요일 시작, 지난주 같은 요일까지', () => {
    const r = periodReport([{ date: '2026-12-01', amount: 1, category_id: 'food' }], 'week', '2026-12-02')
    expect(r.range).toEqual({ from: '2026-11-30', to: '2026-12-02' })
    expect(r.prevRange).toEqual({ from: '2026-11-23', to: '2026-11-25' })
  })

  it('[LG-05] 개인 번호 형식: 숫자 4~12자리', () => {
    expect(isValidPin('0420')).toBe(true)
    expect(isValidPin('123')).toBe(false)
    expect(isValidPin('1234567890123')).toBe(false)
    expect(isValidPin('12a4')).toBe(false)
    expect(isValidPin(1234)).toBe(false)
  })
})

describe('분석 (개인 가계부 · 월 정산)', () => {
  const items = [
    { date: '2026-11-03', amount: 30_000, category_id: 'food', label: '점심' },
    { date: '2026-11-20', amount: 10_000, category_id: 'living', label: '다이소' },
    { date: '2026-12-01', amount: 20_000, category_id: 'food', label: '점심' }, // 화
    { date: '2026-12-06', amount: 5_000, category_id: 'food', label: '커피' }, // 일
  ]

  it('[AN-01] 진행 중인 달: 오늘까지 합계·일평균·월말 예상, 지난달 같은 경과일 비교', async () => {
    const { spendSummary } = await import('../src/family')
    const s = spendSummary(items, 'month', '2026-12-07', '2026-12-07')
    expect(s.range).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect([s.total, s.count, s.avg, s.dailyAvg]).toEqual([25_000, 2, 12_500, 3_571])
    expect(s.forecast).toBe(Math.round((25_000 / 7) * 31))
    expect(s.prevTotal).toBe(30_000) // 11/1~11/7 만
  })

  it('[AN-02] 지난 기간으로 이동하면 기간 전체·예상 없음', async () => {
    const { spendSummary } = await import('../src/family')
    const s = spendSummary(items, 'month', '2026-11-15', '2026-12-07')
    expect([s.total, s.forecast]).toEqual([40_000, null])
  })

  it('[AN-03] 분류별·요일별·월별 합계, 많이 쓴 곳(이름별 합산)', async () => {
    const f = await import('../src/family')
    expect(f.spendByCategory(items).map((c) => [c.category_id, c.total])).toEqual([['food', 55_000], ['living', 10_000]])
    expect(f.spendByDow(items.slice(2))).toEqual([0, 20_000, 0, 0, 0, 0, 5_000])
    expect(f.spendByMonth(items)).toEqual({ '2026-11': 40_000, '2026-12': 25_000 })
    expect(f.topLabels(items, 2)).toEqual([
      { label: '점심', total: 50_000, count: 2, category_id: 'food' },
      { label: '다이소', total: 10_000, count: 1, category_id: 'living' },
    ])
  })

  const it2 = (o: Partial<import('../src/types').SettlementItem>) => ({ id: 'x', section: 'common', section_label: '공동', member_id: null, name: '', amount: 0, balance: null, note: '', sort: 0, source: 'manual', ...o }) as import('../src/types').SettlementItem
  const oct = [it2({ section: 'income', section_label: '수입', name: '월급', amount: 4_000_000 }), it2({ section: 'saving', section_label: '저축', name: '적금', amount: 500_000 }), it2({ name: '외식', amount: 300_000 }), it2({ name: '장보기', amount: 200_000 }), it2({ section: 'loan', section_label: '대출', name: '아파트', amount: 1_000_000, balance: 90_000_000 })]
  const nov = [it2({ section: 'income', section_label: '수입', name: '월급', amount: 4_000_000 }), it2({ section: 'saving', section_label: '저축', name: '적금', amount: 800_000 }), it2({ name: '외식', amount: 200_000 }), it2({ name: '장보기', amount: 260_000 }), it2({ name: '경조사', amount: 100_000 }), it2({ section: 'loan', section_label: '대출', name: '아파트', amount: 1_000_000, balance: 89_000_000 })]

  it('[AN-04] 정산 월별 추이: 저축률·대출 잔액, 오래된 달부터', async () => {
    const { settlementTrend } = await import('../src/family')
    const t = settlementTrend([{ month: '2026-11', items: nov }, { month: '2026-10', items: oct }])
    expect(t.map((x) => x.month)).toEqual(['2026-10', '2026-11'])
    expect(t.map((x) => x.savingRate)).toEqual([0.125, 0.2])
    expect(t.map((x) => x.loanBalance)).toEqual([90_000_000, 89_000_000])
  })

  it('[AN-05] 항목별 전월 대비: 지출성 섹션만 칭찬·야유, 저축 증가는 판정 안 함, 신규 항목 표시', async () => {
    const { settlementItemChanges } = await import('../src/family')
    const c = Object.fromEntries(settlementItemChanges(nov, oct).map((x) => [x.name, x]))
    expect(c['외식']).toMatchObject({ previous: 300_000, diff: -100_000, verdict: 'praise' })
    expect(c['장보기']).toMatchObject({ diff: 60_000, verdict: 'boo' })
    expect(c['적금']).toMatchObject({ diff: 300_000, verdict: null })
    expect(c['경조사']).toMatchObject({ previous: null, verdict: null })
    expect(c['아파트'].verdict).toBeNull()
  })

  it('[AN-06] 공동 항목 추이(상위 n개) · 연간 누적', async () => {
    const { commonItemTrend, settlementTrend, yearSummary } = await import('../src/family')
    const list = [{ month: '2026-10', items: oct }, { month: '2026-11', items: nov }]
    expect(commonItemTrend(list, 2)).toEqual({ months: ['2026-10', '2026-11'], series: [{ name: '외식', values: [300_000, 200_000] }, { name: '장보기', values: [200_000, 260_000] }] })
    const y = yearSummary(settlementTrend(list), '2026')
    expect(y).toMatchObject({ months: 2, income: 8_000_000, saving: 1_300_000 })
    expect(y.savingRate).toBeCloseTo(0.1625)
  })
})

describe('정산 카드 배치', () => {
  const g = (key: string, size = 2) => ({ key, size })
  const month = [g('income:수입', 7), g('loan:대출', 2), g('saving:저축', 5), g('common:공동', 14), g('member:m1', 1), g('member:m2', 10), g('balance:잔액', 8)]

  it('[LY-01] 구성원 키는 이름이 아니라 id (이름이 바뀌어도 자리 유지)', async () => {
    const { sectionKey } = await import('../src/family')
    expect(sectionKey({ section: 'member', section_label: '폴턍', member_id: 'm1' })).toBe('member:m1')
    expect(sectionKey({ section: 'member', section_label: '아빠', member_id: 'm1' })).toBe('member:m1')
    expect(sectionKey({ section: 'common', section_label: '공동', member_id: null })).toBe('common:공동')
  })

  it('[LY-02] 저장된 배치가 없으면 기본 열: 수입·잔액 | 대출·저축 | 공동 | 구성원', async () => {
    const { arrangeSections } = await import('../src/family')
    const cols = arrangeSections(month, null).map((c) => c.map((x) => x.key))
    expect(cols).toEqual([['income:수입', 'balance:잔액'], ['loan:대출', 'saving:저축'], ['common:공동'], ['member:m1', 'member:m2']])
  })

  it('[LY-03] 저장된 배치 순서를 따르고, 이번 달에 없는 섹션은 건너뜀', async () => {
    const { arrangeSections } = await import('../src/family')
    const saved = [['common:공동'], ['income:수입', 'loan:대출', 'other:기타'], ['member:m2', 'member:m1'], ['saving:저축', 'balance:잔액']]
    const cols = arrangeSections(month, saved).map((c) => c.map((x) => x.key))
    expect(cols).toEqual([['common:공동'], ['income:수입', 'loan:대출'], ['member:m2', 'member:m1'], ['saving:저축', 'balance:잔액']])
  })

  it('[LY-04] 처음 보는 섹션은 가장 짧은 열 끝에 자동 배치', async () => {
    const { arrangeSections } = await import('../src/family')
    const saved = [['common:공동'], ['income:수입'], ['member:m1'], ['balance:잔액']]
    const cols = arrangeSections([g('common:공동', 14), g('income:수입', 7), g('member:m1', 1), g('balance:잔액', 8), g('other:여행', 3)], saved)
    expect(cols[2].map((x) => x.key)).toEqual(['member:m1', 'other:여행'])
  })

  it('[LY-05] 좁은 화면: 열 순서대로 이어 붙여 n열로 다시 배치', async () => {
    const { arrangeSections, reflowColumns } = await import('../src/family')
    const one = reflowColumns(arrangeSections(month, null), 1)
    expect(one[0].map((x) => x.key)).toEqual(['income:수입', 'balance:잔액', 'loan:대출', 'saving:저축', 'common:공동', 'member:m1', 'member:m2'])
    const two = reflowColumns(arrangeSections(month, null), 2)
    expect(two.flat()).toHaveLength(7)
  })

  it('[LY-06] 저장 합치기: 이번 달에 안 보인 섹션은 원래 열 끝에 남김', async () => {
    const { mergeLayout } = await import('../src/family')
    const prev = [['income:수입', 'other:여행'], ['loan:대출'], ['common:공동'], ['member:m1']]
    expect(mergeLayout([['common:공동'], ['income:수입', 'loan:대출'], [], ['member:m1']], prev)).toEqual([['common:공동', 'other:여행'], ['income:수입', 'loan:대출'], [], ['member:m1']])
  })

  it('[LY-07] 배치 형식 검증 (중복·형식 오류 거부)', async () => {
    const { isValidLayout } = await import('../src/family')
    expect(isValidLayout([['a'], ['b', 'c'], [], ['d']])).toBe(true)
    expect(isValidLayout([['a'], ['a']])).toBe(false)
    expect(isValidLayout([['']])).toBe(false)
    expect(isValidLayout('x')).toBe(false)
    expect(isValidLayout(Array(7).fill([]))).toBe(false)
  })
})
