import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import {
  BUILTIN_PROFILES, detectProfiles, makeDecorator, prepareWithProfile, profileFromMapping, SAMSUNG_PROFILE, TEMPLATE_PROFILE, GENERIC_CARD_PROFILE,
} from '../src/profiles'
import { decodeText, readAnyFile } from '../src/fileReader'
import { applySourceFilter, cardSourceId } from '../src/institutions'
import { ledgerToTransaction } from '../src/ledgerLink'
import { applyImport, importSheets } from '../src/importer'
import { DEFAULT_CATEGORIES } from '../src/categorize'
import { emptyStore, meta, row, tx, workbook } from './helpers'
import type { Sheet } from '../src/types'

/** 다른 카드사 형식 (가상): 칸 이름이 다르고 날짜·시각이 한 칸 */
const otherCard = (rows: unknown[][]): Sheet[] => [{ name: '이용내역', rows: [['카드사 이용내역 조회'], [], ['이용일시', '이용하신곳', '이용금액', '승인번호', '카드번호'], ...rows] }]

describe('프로필 자동 인식', () => {
  it('[PF-01] 삼성카드 파일 → 삼성카드 프로필 (가장 높은 점수)', () => {
    const c = detectProfiles(workbook([row('2026.11.01', '10:00:00', 'A', 1, '1')]), BUILTIN_PROFILES)
    expect(c[0].profile.id).toBe('samsung_card')
    expect(c.map((x) => x.profile.id)).toContain('generic_card')
  })

  it('[PF-02] 삼성카드는 기존 중복 키 그대로 (하위 호환), 결제수단은 카드 끝4자리별', () => {
    const sheets = workbook([row('2026.11.01', '10:00:00', 'A', 1000, '12345678')])
    const p = prepareWithProfile(sheets, SAMSUNG_PROFILE)
    expect(p.parsed[0].tx_key).toBe('3109|2026-11-01|12345678')
    expect(p.sourceIds).toEqual([cardSourceId('samsung_card', '3109')])
    expect(p.newCardSources).toEqual([{ id: 'src_samsung_card_3109', last4: '3109' }])
    expect(p.needSource).toBe(false)
    // 예전 방식(prepareImport)과 키가 같아 재업로드해도 중복 없음
    const old = importSheets(sheets, emptyStore(), meta())
    expect(old.store.transactions[0].tx_key).toBe(p.parsed[0].tx_key)
  })

  it('[PF-03] 다른 카드사 형식 → 일반 카드 프로필 후보, 날짜·시각 한 칸 분리, 결제수단 선택 필요', () => {
    const sheets = otherCard([['2026-11-03 14:05', '편의점', '3,500', '000111', '9411-****-****-7777']])
    const c = detectProfiles(sheets, BUILTIN_PROFILES)
    expect(c.map((x) => x.profile.id)).toEqual(['generic_card'])
    const p = prepareWithProfile(sheets, GENERIC_CARD_PROFILE)
    expect(p.parsed[0]).toMatchObject({ approved_date: '2026-11-03', approved_time: '14:05:00', merchant_raw: '편의점', amount: 3500 })
    expect(p.needSource).toBe(true) // 기관을 모르니 결제수단을 골라야 함
    const p2 = prepareWithProfile(sheets, GENERIC_CARD_PROFILE, 'src_x')
    expect(p2.needSource).toBe(false)
    expect(p2.parsed[0].tx_key).toBe('src_x|7777|2026-11-03|000111') // 결제수단 id 가 키 앞에
  })

  it('[PF-04] 카드사가 달라 승인번호가 같아도 키가 겹치지 않음', () => {
    const a = prepareWithProfile(otherCard([['2026-11-03', 'A', '1,000', '555', '']]), GENERIC_CARD_PROFILE, 'src_a').parsed[0].tx_key
    const b = prepareWithProfile(otherCard([['2026-11-03', 'A', '1,000', '555', '']]), GENERIC_CARD_PROFILE, 'src_b').parsed[0].tx_key
    expect(a).not.toBe(b)
  })

  it('[PF-05] 칸 짝짓기 → 사용자 프로필: 머리줄이 같으면 최우선 인식, 월/일/연·음수 환불', () => {
    const header = ['Date', 'Store', 'Amt', 'Memo']
    const sheets: Sheet[] = [{ name: 'Sheet1', rows: [header, ['11/30/2026', 'COFFEE', '4500', ''], ['12/01/2026', 'REFUND', '-2000', '']] }]
    expect(detectProfiles(sheets, BUILTIN_PROFILES)).toEqual([]) // 기본 프로필로는 못 읽음
    const prof = profileFromMapping(
      { name: '해외카드', institution: 'other', kind: 'card', sheetName: 'Sheet1', headerRow: 0, header, columns: { date: 0, merchant: 1, amount: 2 }, cancel: 'negative', dateOrder: 'mdy' },
      'user_1',
    )
    const c = detectProfiles(sheets, [prof, ...BUILTIN_PROFILES])
    expect(c[0].profile.id).toBe('user_1')
    expect(c[0].score).toBeGreaterThanOrEqual(100)
    const p = prepareWithProfile(sheets, prof, 'src_x')
    expect(p.parsed.map((t) => [t.approved_date, t.amount, t.status])).toEqual([['2026-11-30', 4500, 'approved'], ['2026-12-01', -2000, 'approved']])
  })

  it('[PF-06] 현금·계좌 양식: 분류·결제방식·사용자·메모를 행마다 반영', () => {
    const sheets: Sheet[] = [{ name: 'CSV', rows: [['날짜', '금액', '내용', '분류', '결제수단', '사용한 사람', '메모'], ['2026-12-01', '12000', '시장 반찬', '마트·장보기', '현금', '찡코', '저녁'], ['2026-12-02', '50000', '학원비', '없는분류', '계좌이체', '', '']]}]
    expect(detectProfiles(sheets, BUILTIN_PROFILES)[0].profile.id).toBe('manual_template')
    const p = prepareWithProfile(sheets, TEMPLATE_PROFILE, 'src_cash')
    const r = applyImport(p, emptyStore(), {
      ...meta(),
      decorate: makeDecorator(p, { categories: DEFAULT_CATEGORIES, members: [{ id: 'm2', name: '찡코' }] }),
    })
    const [a, b] = r.store.transactions.sort((x, y) => x.approved_date.localeCompare(y.approved_date))
    expect(a).toMatchObject({ category_id: 'mart', category_source: 'manual', method: 'cash', member_id: 'm2', memo: '저녁', source_id: 'src_cash', origin: 'csv' })
    expect(b).toMatchObject({ method: 'transfer', member_id: null, category_source: 'rule' }) // 없는 분류 → 규칙으로 자동 분류
    expect('extra' in a).toBe(false) // 해석용 값은 저장하지 않음
  })
})

describe('파일 판별', () => {
  it('[FR-01] CSV: UTF-8 이 아니면 EUC-KR 로 해석', () => {
    const euckr = new Uint8Array([0xb3, 0xaf, 0xc2, 0xa5, 0x2c, 0xb1, 0xdd, 0xbe, 0xd7, 0x2c, 0xb3, 0xbb, 0xbf, 0xeb, 0x0d, 0x0a, 0x32, 0x30, 0x32, 0x36, 0x2d, 0x31, 0x32, 0x2d, 0x30, 0x31, 0x2c, 0x31, 0x30, 0x30, 0x2c, 0x41])
    expect(decodeText(euckr).encoding).toBe('euc-kr')
    const r = readAnyFile(euckr, 'cash.csv')
    expect(r.format).toBe('csv(euc-kr)')
    expect(r.sheets[0].rows).toEqual([['날짜', '금액', '내용'], ['2026-12-01', '100', 'A']])
    expect(readAnyFile(new TextEncoder().encode('﻿날짜,금액,내용\n2026-12-01,1,B'), 'a.csv').format).toBe('csv(utf-8)')
  })

  it('[FR-02] 확장자만 .xls 인 HTML 표도 읽음', () => {
    const html = '<html><body><table><tr><td>승인일자</td><td>가맹점명</td><td>승인금액</td></tr><tr><td>2026.11.01</td><td>테스트</td><td>1,000</td></tr></table></body></html>'
    const r = readAnyFile(new TextEncoder().encode(html), '이용내역.xls')
    expect(r.format).toBe('html-xls')
    expect(r.sheets[0].rows[1]).toContain('테스트')
  })

  it('[FR-04] 명세서형 HTML(닫는 태그 공백·한글 날짜·띄어 쓴 소계·0원 행)', () => {
    const tr = (...c: string[]) => `<tr>${c.map((v) => `<td>${v}</td   >`).join('')}</tr>`
    const html = '<html><body><table>' +
      '<tr><th colspan="4">2026년 12월 이용대금명세서</th></tr>' +
      '<tr><th>이용일</th><th>이용카드</th><th>이용가맹점</th><th>이용금액</th></tr>' +
      tr('2026년 10월 28일', '본인 테스트카드', '가상주유소', '30,000') +
      tr('2026년 10월 28일', '본인 테스트카드', '유류세환급 안내', '0') +
      tr('2026년 11월 06일', '본인 테스트카드', '가상마트', '12,500') +
      tr('-', '', '일 시 불 소계 2 건', '0') +
      tr('-', '', '총 합계 2 건', '42,500') +
      '</table></body></html>'
    const r = readAnyFile(new TextEncoder().encode(html), 'card.xls')
    expect(r.sheets[0].rows[2]).toEqual(['2026년 10월 28일', '본인 테스트카드', '가상주유소', 30000])
    const p = prepareWithProfile(r.sheets, GENERIC_CARD_PROFILE)
    expect(p.errors).toEqual([])
    expect(p.parsed.map((t) => [t.approved_date, t.merchant_raw, t.amount])).toEqual([
      ['2026-10-28', '가상주유소', 30000],
      ['2026-11-06', '가상마트', 12500],
    ])
  })

  it('[FR-03] xlsx 는 내용으로 판별', () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a']]), 'S')
    expect(readAnyFile(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer), 'x.bin').format).toBe('xlsx')
  })
})

describe('공통 필터 · 개인 가계부 연결', () => {
  it('[FL-01] 카드사·은행·결제수단 필터', () => {
    const sources = [{ id: 's1', institution: 'samsung_card' }, { id: 's2', institution: 'shinhan_card' }, { id: 'c', institution: 'cash' }]
    const txs = [tx({ approved_date: '2026-11-01', amount: 1, source_id: 's1' }), tx({ approved_date: '2026-11-01', amount: 2, source_id: 's2' }), tx({ approved_date: '2026-11-01', amount: 3, source_id: 'c' }), tx({ approved_date: '2026-11-01', amount: 4, source_id: null })]
    expect(applySourceFilter(txs, sources, { institutions: [], sources: [] })).toHaveLength(4)
    expect(applySourceFilter(txs, sources, { institutions: ['shinhan_card', 'cash'], sources: [] }).map((t) => t.amount)).toEqual([2, 3])
    expect(applySourceFilter(txs, sources, { institutions: [], sources: ['s1'] }).map((t) => t.amount)).toEqual([1])
    expect(applySourceFilter(txs, sources, { institutions: ['samsung_card'], sources: ['s2'] })).toEqual([])
  })

  it('[FL-02] 개인 가계부 기록 → 가족 거래 (본인·현금·출처 표시, 고정 id·키)', () => {
    const t = ledgerToTransaction({ id: 'le1', member_id: 'm1', date: '2026-12-05', amount: 12000, category_id: 'food', memo: '', created_at: 'c', updated_at: 'u', share_to_family: true, source_id: null }, '외식·카페')
    expect(t).toMatchObject({ id: 'tx_le_le1', tx_key: 'ledger|le1', merchant_raw: '외식·카페', member_id: 'm1', source_id: 'src_cash', method: 'cash', origin: 'ledger', ledger_entry_id: 'le1', category_source: 'manual' })
  })
})
