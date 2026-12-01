import { describe, expect, it } from 'vitest'
import { categorize, defaultRules, normalizeMerchant, sortRules, UNCATEGORIZED } from '../src/categorize'
import { reapplyRules } from '../src/importer'
import type { MerchantRule } from '../src/types'
import { emptyStore, tx } from './helpers'

const rules = sortRules(defaultRules())
const c = (m: string) => categorize(m, rules)

describe('업종 분류', () => {
  it('[CT-01] 쿠팡이츠는 배달, 쿠팡은 온라인쇼핑 (구체적인 키워드 우선)', () => {
    expect(c('쿠팡이츠')).toBe('delivery')
    expect(c('쿠팡')).toBe('online')
  })

  it('[CT-02] 쿠팡(와우 멤버십)은 구독 (우선순위 규칙)', () => {
    expect(c('쿠팡(와우 멤버십)')).toBe('subscription')
  })

  it('[CT-03] 샘플 파일 가맹점 분류', () => {
    const cases: Record<string, string> = {
      '(주)이마트 동백점': 'mart',
      '지에스더프레시 용인동백점': 'mart',
      'CU(씨유)기흥백현점': 'convenience',
      '주식회사 아성다이소': 'living',
      '용인제일산부인과  의원': 'medical',
      '365한결탑마취통증의학과의원': 'medical',
      '미래I소아과의원': 'medical',
      '신동백약국': 'medical',
      '이인(상)휴게주소': 'food',
      '이수경칼국수': 'food',
      '고봉민김밥인 용인동백점': 'food',
      '한국철도공사_간편': 'transport',
      'AK PLAZA 세이브힐즈구': 'dept',
      '롯데쇼핑 (주) 딘타이펑': 'dept',
      '넷플릭스서비시스코리아 유한회사': 'subscription',
      '구글페이먼트코리아 유한회사': 'subscription',
      '네이버페이 네이버': 'online',
      '상품권_NICEP': 'etc',
    }
    for (const [m, expected] of Object.entries(cases)) expect([m, c(m)]).toEqual([m, expected])
  })

  it('[CT-04] 규칙에 없는 가맹점은 미분류', () => {
    expect(c('주식회사 슬로우제이')).toBe(UNCATEGORIZED)
  })

  it('[CT-05] 대소문자·공백 무시', () => {
    expect(c('ak plaza 분당')).toBe('dept')
    expect(c('netflix.com')).toBe('subscription')
  })

  it('[CT-06] 사용자 규칙이 기본 규칙보다 우선', () => {
    const user: MerchantRule = { id: 'u1', pattern: '쿠팡', match: 'contains', category_id: 'living', priority: 0, source: 'user' }
    expect(categorize('쿠팡이츠', sortRules([...defaultRules(), user]))).toBe('living')
  })

  it('[CT-07] 정확일치 규칙은 법인표기를 뺀 가맹점명과 비교', () => {
    const user: MerchantRule = { id: 'u1', pattern: '슬로우제이', match: 'exact', category_id: 'food', priority: 0, source: 'user' }
    const r = sortRules([...defaultRules(), user])
    expect(categorize('주식회사 슬로우제이', r)).toBe('food')
    expect(categorize('슬로우제이 2호점', r)).toBe(UNCATEGORIZED)
  })

  it('[CT-08] 가맹점명 정규화', () => {
    expect(normalizeMerchant('(주)이마트 동백점')).toBe('이마트 동백점')
    expect(normalizeMerchant('주식회사  아성다이소')).toBe('아성다이소')
    expect(normalizeMerchant('넷플릭스서비시스코리아 유한회사')).toBe('넷플릭스서비시스코리아')
  })

  it('[CT-09] 규칙 재적용: 자동분류만 바뀌고 수동 지정은 유지', () => {
    const user: MerchantRule = { id: 'u1', pattern: '슬로우제이', match: 'contains', category_id: 'food', priority: 0, source: 'user' }
    const store = {
      ...emptyStore(),
      rules: [...defaultRules(), user],
      transactions: [
        tx({ approved_date: '2026-11-19', amount: 1, merchant_raw: '주식회사 슬로우제이', category_id: UNCATEGORIZED }),
        tx({ approved_date: '2026-11-19', amount: 1, merchant_raw: '주식회사 슬로우제이', category_id: 'kids', category_source: 'manual' }),
      ],
    }
    const r = reapplyRules(store, 'now')
    expect(r.changed).toBe(1)
    expect(r.store.transactions.map((t) => t.category_id)).toEqual(['food', 'kids'])
  })
})
